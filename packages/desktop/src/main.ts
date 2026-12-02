import { accessSync, constants as fsConstants, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DfeRegistrySchema,
  IPC_CHANNELS,
  isLoopbackHostname,
  openDatabase,
  type NtcDatabase,
} from '@ntc/core';
import { createDesktopIpcController } from './ipc-handlers.js';
import { createCertificateVerifyProc } from './cert-verifier.js';
import { SafeStorageSecretStore } from './secret-store.js';

export const STRICT_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'none'";

const DATA_SUBDIRECTORIES = ['ncs', 'cache', 'repos', 'worktrees', 'artifacts'] as const;

/** Resolves the repository-root `data/` directory for unpacked desktop runs. */
export function resolveDefaultWorkspaceDataDir(baseDir = import.meta.dirname): string {
  return path.resolve(baseDir, '../../../data');
}

/**
 * Ensures the root data directory and its standard runtime subdirectories (`ncs`, `cache`,
 * `repos`, `worktrees`, `artifacts`) exist on disk before opening SQLite or SafeStorage.
 */
export function ensureNtcDataDirectories(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true });
  for (const subdir of DATA_SUBDIRECTORIES) {
    mkdirSync(path.join(dataDir, subdir), { recursive: true });
  }
}

/**
 * Resolves `NTC_DATA_DIR` override in unpacked runs, defaulting to workspace `data/` when unpacked
 * or `app.getPath('userData')` when packaged.
 */
export function resolveNtcDataDir(
  env: NodeJS.ProcessEnv = process.env,
  fallbackUserDataDir = resolveDefaultWorkspaceDataDir(),
  isPackaged = false,
): string {
  if (!isPackaged) {
    const configured = env.NTC_DATA_DIR?.trim();
    if (configured) {
      return path.resolve(configured);
    }
  }
  return fallbackUserDataDir;
}

/** Validates dev server URL strictly in unpackaged dev runs; always returns `undefined` when packaged. */
export function resolveDevServerUrl(isPackaged: boolean, rawUrl?: string): string | undefined {
  if (isPackaged || !rawUrl?.trim()) {
    return undefined;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === 'http:' &&
      !parsed.username &&
      !parsed.password &&
      isLoopbackHostname(parsed.hostname)
    ) {
      return parsed.origin;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Returns locked-down Electron BrowserWindow `webPreferences` disabling Node in renderer. */
export function buildHardenedWebPreferences(preloadPath: string): {
  readonly preload: string;
  readonly contextIsolation: true;
  readonly nodeIntegration: false;
  readonly nodeIntegrationInWorker: false;
  readonly nodeIntegrationInSubFrames: false;
  readonly sandbox: true;
  readonly webSecurity: true;
  readonly allowRunningInsecureContent: false;
  readonly webviewTag: false;
  readonly navigateOnDragDrop: false;
} {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
  };
}

/** Returns locked-down BrowserWindow constructor options with the native menu bar disabled. */
export function buildMainWindowOptions(preloadPath: string): {
  readonly width: 1280;
  readonly height: 840;
  readonly title: string;
  readonly autoHideMenuBar: true;
  readonly webPreferences: ReturnType<typeof buildHardenedWebPreferences>;
} {
  return {
    width: 1280,
    height: 840,
    title: 'NT Conformidade — SEF/MG',
    autoHideMenuBar: true,
    webPreferences: buildHardenedWebPreferences(preloadPath),
  };
}

/** Validates that an external URL uses HTTPS without embedded credentials before delegating to the OS browser. */
export async function openValidatedExternalUrl(
  targetUrl: string,
  openExternalFn: (url: string) => Promise<void>,
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('URL externa inválida');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Somente URLs HTTPS sem credenciais podem ser abertas');
  }
  await openExternalFn(parsed.toString());
}

/** Validates whether a top-level renderer navigation URL matches the bundled UI HTML file or loopback dev origin. */
export function isAllowedNavigationUrl(
  targetUrl: string,
  appHtmlPath: string,
  devServerUrl?: string,
): boolean {
  let targetParsed: URL;
  try {
    targetParsed = new URL(targetUrl);
  } catch {
    return false;
  }
  if (targetParsed.username || targetParsed.password) {
    return false;
  }

  if (devServerUrl) {
    try {
      const devParsed = new URL(devServerUrl);
      if (targetParsed.protocol === devParsed.protocol && targetParsed.origin === devParsed.origin) {
        return true;
      }
    } catch {
      return false;
    }
  }

  if (targetParsed.protocol !== 'file:') {
    return false;
  }
  try {
    return path.resolve(fileURLToPath(targetParsed)) === path.resolve(appHtmlPath);
  } catch {
    return false;
  }
}

function resolveBundledResource(
  resourcesPath: string | undefined,
  prodRel: string,
  devRel: string,
  isPackaged: boolean,
): string {
  if (resourcesPath) {
    const prodPath = path.join(resourcesPath, prodRel);
    try {
      accessSync(prodPath, fsConstants.R_OK);
      return prodPath;
    } catch (error) {
      if (isPackaged) {
        throw new Error(`Recurso empacotado obrigatório ausente: '${prodRel}'`, { cause: error });
      }
    }
  }
  return path.resolve(import.meta.dirname, devRel);
}

function seedDefaultDfeRegistry(db: NtcDatabase, registryPath: string): void {
  const raw = readFileSync(registryPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`JSON inválido no catálogo padrão '${registryPath}'`, { cause: error });
  }
  db.seedDefaultRepos(DfeRegistrySchema.parse(parsed));
}

function applySessionSecurityPolicies(session: Electron.Session): void {
  session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler?.(() => false);
  session.setCertificateVerifyProc(createCertificateVerifyProc());
  session.webRequest.onHeadersReceived((details, callback) => {
    const cleanedHeaders: Record<string, string | string[]> = {};
    for (const [headerName, headerValue] of Object.entries(details.responseHeaders ?? {})) {
      if (headerName.toLowerCase() !== 'content-security-policy' && headerValue !== undefined) {
        cleanedHeaders[headerName] = headerValue;
      }
    }
    cleanedHeaders['Content-Security-Policy'] = [STRICT_CSP_HEADER];
    callback({ responseHeaders: cleanedHeaders });
  });
}

function attachWindowSecurityGuards(
  window: Electron.BrowserWindow,
  uiHtmlPath: string,
  devServerUrl: string | undefined,
): void {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (navEvent, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, uiHtmlPath, devServerUrl)) {
      navEvent.preventDefault();
    }
  });
  window.webContents.on('will-redirect', (navEvent, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, uiHtmlPath, devServerUrl)) {
      navEvent.preventDefault();
    }
  });
  window.webContents.on('will-attach-webview', (attachEvent) => {
    attachEvent.preventDefault();
  });
}

/**
 * On Linux sessions without `XDG_CURRENT_DESKTOP` (such as WSL2/WSLg), Chromium skips
 * Secret Service auto-detection and falls back to `basic_text` (`isEncryptionAvailable() === false`).
 * Pointing `password-store` at `gnome-libsecret` when a D-Bus session bus is present restores
 * OS keyring encryption via `gnome-keyring-daemon` before `app.whenReady()`.
 */
export function configureLinuxKeyringBackend(options: {
  readonly platform: string;
  readonly env: NodeJS.ProcessEnv;
  readonly commandLine: {
    hasSwitch(name: string): boolean;
    appendSwitch(name: string, value?: string): void;
  };
}): boolean {
  if (options.platform !== 'linux') {
    return false;
  }
  if (options.commandLine.hasSwitch('password-store')) {
    return false;
  }
  if (options.env.XDG_CURRENT_DESKTOP?.trim()) {
    return false;
  }
  if (!options.env.DBUS_SESSION_BUS_ADDRESS?.trim()) {
    return false;
  }
  options.commandLine.appendSwitch('password-store', 'gnome-libsecret');
  return true;
}

/**
 * On WSL2/WSLg or Linux hosts without `/dev/dri`, Chromium's hardware GPU process often fails
 * initialization (`viz_main_impl.cc` / `GpuControl.CreateCommandBuffer`). Disabling hardware
 * acceleration before `app.whenReady()` prevents GPU process crashes while keeping the sandbox
 * active via software rendering. Set `NTC_DISABLE_GPU=0` to opt out or `NTC_DISABLE_GPU=1` to force.
 */
export function configureLinuxGpuAcceleration(options: {
  readonly platform: string;
  readonly env: NodeJS.ProcessEnv;
  readonly commandLine: {
    hasSwitch(name: string): boolean;
    appendSwitch(name: string, value?: string): void;
  };
  readonly disableHardwareAcceleration: () => void;
  readonly hasDriDevice?: () => boolean;
}): boolean {
  const override = options.env.NTC_DISABLE_GPU?.trim().toLowerCase();
  if (override === '0' || override === 'false') {
    return false;
  }
  const forceDisable = override === '1' || override === 'true';
  if (!forceDisable) {
    if (options.platform !== 'linux') {
      return false;
    }
    const isWsl = Boolean(
      options.env.WSL_DISTRO_NAME?.trim() ||
        options.env.WSL_INTEROP?.trim() ||
        options.env.WSL2_GUI_APPS_ENABLED?.trim(),
    );
    const hasDri = options.hasDriDevice ? options.hasDriDevice() : existsSync('/dev/dri');
    if (!isWsl && hasDri) {
      return false;
    }
  }
  options.disableHardwareAcceleration();
  if (!options.commandLine.hasSwitch('disable-gpu')) {
    options.commandLine.appendSwitch('disable-gpu');
  }
  return true;
}

/** Boots Electron BrowserWindow, SQLite WAL database, SafeStorage vault, CSP, and IPC channels. */
export async function bootstrapDesktopApp(): Promise<void> {
  const { app, BrowserWindow, ipcMain, Menu, net, safeStorage, session, shell } =
    await import('electron');
  configureLinuxGpuAcceleration({
    platform: process.platform,
    env: process.env,
    commandLine: app.commandLine,
    disableHardwareAcceleration: () => app.disableHardwareAcceleration(),
  });
  configureLinuxKeyringBackend({
    platform: process.platform,
    env: process.env,
    commandLine: app.commandLine,
  });
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const isPackaged = app.isPackaged;
  const fallbackDataDir = isPackaged
    ? app.getPath('userData')
    : resolveDefaultWorkspaceDataDir();
  const dataDir = resolveNtcDataDir(process.env, fallbackDataDir, isPackaged);
  ensureNtcDataDirectories(dataDir);
  const db = openDatabase(path.join(dataDir, 'ntc.sqlite'));
  let controller: ReturnType<typeof createDesktopIpcController> | null = null;
  let dbClosed = false;
  const safeClose = (): void => {
    controller?.dispose();
    if (!dbClosed) {
      dbClosed = true;
      db.close();
    }
  };
  app.on('will-quit', safeClose);

  try {
    const resourcesPath =
      'resourcesPath' in process && typeof process.resourcesPath === 'string'
        ? process.resourcesPath
        : undefined;
    const registryPath = resolveBundledResource(
      isPackaged ? resourcesPath : undefined,
      'config/dfe-registry.default.json',
      '../../../config/dfe-registry.default.json',
      isPackaged,
    );
    seedDefaultDfeRegistry(db, registryPath);

    const oracleJarPath = resolveBundledResource(
      isPackaged ? resourcesPath : undefined,
      'oracle/xsd-oracle.jar',
      '../../../tools/xsd-oracle/target/xsd-oracle.jar',
      isPackaged,
    );
    const secretStore = new SafeStorageSecretStore({
      vaultFilePath: path.join(dataDir, 'secrets.enc.json'),
      backend: safeStorage,
    });
    applySessionSecurityPolicies(session.defaultSession);

    const uiHtmlPath = isPackaged
      ? path.join(resourcesPath ?? '', 'ui', 'index.html')
      : path.resolve(import.meta.dirname, '../../ui/dist/index.html');
    const devServerUrl = resolveDevServerUrl(isPackaged, process.env.VITE_DEV_SERVER_URL);
    const allowedOrigins = [
      pathToFileURL(uiHtmlPath).toString(),
      ...(devServerUrl ? [devServerUrl] : []),
    ];

    let mainWindow: InstanceType<typeof BrowserWindow> | null = null;
    const desktopFetchFn: typeof fetch = (input, init) => {
      const targetUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      return net.fetch(targetUrl, init as Parameters<typeof net.fetch>[1]);
    };
    controller = createDesktopIpcController({
      db,
      secretStore,
      dataDir,
      oracleJarPath,
      allowedSenderOrigins: allowedOrigins,
      fetchFn: desktopFetchFn,
      emitProgress: (event) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.RUN_PROGRESS, event);
        }
      },
      openExternalUrl: (targetUrl) =>
        openValidatedExternalUrl(targetUrl, (url) => shell.openExternal(url)),
    });
    controller.register(ipcMain);

    const preloadPath = path.resolve(import.meta.dirname, 'preload/preload.cjs');
    mainWindow = new BrowserWindow(buildMainWindowOptions(preloadPath));
    mainWindow.removeMenu();
    attachWindowSecurityGuards(mainWindow, uiHtmlPath, devServerUrl);
    mainWindow.on('closed', () => {
      mainWindow = null;
      controller?.dispose();
    });

    if (devServerUrl) {
      await mainWindow.loadURL(devServerUrl);
    } else {
      await mainWindow.loadFile(uiHtmlPath);
    }
  } catch (error) {
    safeClose();
    throw error;
  }
}

if (typeof process !== 'undefined' && process.versions?.electron) {
  void bootstrapDesktopApp().catch((error: unknown) => {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[desktop] Falha fatal ao iniciar aplicação: ${msg}`);
    process.exitCode = 1;
  });
}
