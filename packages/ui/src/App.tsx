import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplyNcOutcome,
  ByokConfig,
  ListCopilotModelsResult,
  NtcDesktopApi,
  RunProgressEvent,
} from '@ntc/core';
import {
  DEFAULT_COPILOT_MODEL_ID,
  buildByokTokenAvailability,
  normalizeCopilotByokConfig,
  toErrorMessage,
} from './api/helpers.js';
import { resolveDesktopApi } from './api/ipc-client.js';
import { Layout, type NavTabId } from './components/Layout.js';
import { DashboardNts } from './pages/DashboardNts.js';
import { DiffAndPr } from './pages/DiffAndPr.js';
import { NcReview } from './pages/NcReview.js';
import { RepoRegistry } from './pages/RepoRegistry.js';
import { SettingsByokDoctor } from './pages/SettingsByokDoctor.js';

export const DEFAULT_BYOK_CONFIG: ByokConfig = {
  provider: 'github-copilot',
  modelId: DEFAULT_COPILOT_MODEL_ID,
  operatorName: 'Operador',
  secretKeyRef: 'ntc:llm:github-copilot',
  authMode: 'copilot-oauth-device',
};

export function App({ api: injectedApi }: { readonly api?: NtcDesktopApi }) {
  const baseApi = useMemo(() => resolveDesktopApi(injectedApi), [injectedApi]);
  const [activeTab, setActiveTab] = useState<NavTabId>('dashboard');
  const [latestProgress, setLatestProgress] = useState<RunProgressEvent | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedXsdDir, setSelectedXsdDir] = useState('');
  const [byokConfig, setByokConfig] = useState<ByokConfig>(DEFAULT_BYOK_CONFIG);
  const [isCopilotConnected, setIsCopilotConnected] = useState(false);
  const [copilotModelsResult, setCopilotModelsResult] = useState<ListCopilotModelsResult | null>(null);
  const [applyingRunId, setApplyingRunId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyOutcome, setApplyOutcome] = useState<ApplyNcOutcome | null>(null);
  const [homeResetKey, setHomeResetKey] = useState(0);
  const isMountedRef = useRef(true);
  const applyingRunIdRef = useRef<string | null>(null);
  const latestProgressRef = useRef<RunProgressEvent | null>(null);

  applyingRunIdRef.current = applyingRunId;
  latestProgressRef.current = latestProgress;

  const clearIdleProgressBanner = useCallback((force = false) => {
    if (
      force ||
      applyingRunIdRef.current === null ||
      latestProgressRef.current?.status === 'FAILED'
    ) {
      setLatestProgress(null);
    }
  }, []);

  const refreshCopilotQuota = useCallback(
    async (config: ByokConfig): Promise<void> => {
      const effectiveConfig = normalizeCopilotByokConfig(config);
      try {
        const modelsRes = await baseApi.listCopilotModels({
          ...(effectiveConfig.endpointUrl ? { endpointUrl: effectiveConfig.endpointUrl } : {}),
          ...(effectiveConfig.enterpriseSlug
            ? { enterpriseSlug: effectiveConfig.enterpriseSlug }
            : {}),
        });
        if (isMountedRef.current) {
          setCopilotModelsResult(modelsRes);
        }
      } catch {
        // Keep existing quota snapshot when background refresh fails.
      }
    },
    [baseApi],
  );

  const api = useMemo<NtcDesktopApi>(() => {
    function withClear<TArgs extends readonly unknown[], TResult>(
      fn: (...args: TArgs) => Promise<TResult>,
      forceClear = false,
    ): (...args: TArgs) => Promise<TResult> {
      return (...args: TArgs) => {
        clearIdleProgressBanner(forceClear);
        return fn(...args);
      };
    }

    function withQuotaRefresh<TReq extends { readonly byokConfig: ByokConfig }, TRes>(
      fn: (req: TReq) => Promise<TRes>,
    ): (req: TReq) => Promise<TRes> {
      return withClear(
        (req: TReq) =>
          fn(req).finally(() => {
            void refreshCopilotQuota(req.byokConfig);
          }),
        true,
      );
    }

    return Object.freeze<NtcDesktopApi>({
      syncSvrs: withClear((req) => baseApi.syncSvrs(req)),
      listNts: (req) => baseApi.listNts(req),
      viewNt: withClear((req) => baseApi.viewNt(req)),
      openParser: withClear((req) => baseApi.openParser(req)),
      importManualNt: withClear((req) => baseApi.importManualNt(req)),
      listRepos: () => baseApi.listRepos(),
      saveRepo: withClear((repo) => baseApi.saveRepo(repo)),
      listRuns: (req) => baseApi.listRuns(req),
      runDoctor: withClear((req) => baseApi.runDoctor(req)),
      checkCompliance: withQuotaRefresh((req) => baseApi.checkCompliance(req)),
      getNc: (req) => baseApi.getNc(req),
      saveNc: withClear((req) => baseApi.saveNc(req)),
      applyNc: withQuotaRefresh((req) => baseApi.applyNc(req)),
      getPendingGate: (req) => baseApi.getPendingGate(req),
      confirmPreBuildDiff: withClear((req) => baseApi.confirmPreBuildDiff(req)),
      openPr: withClear((req) => baseApi.openPr(req)),
      setSecret: withClear((req) => baseApi.setSecret(req)),
      getSecretStatus: (req) => baseApi.getSecretStatus(req),
      getByokConfig: () => baseApi.getByokConfig(),
      saveByokConfig: withClear((cfg) => baseApi.saveByokConfig(cfg)),
      startCopilotAuth: withClear(() => baseApi.startCopilotAuth()),
      pollCopilotAuth: (req) => baseApi.pollCopilotAuth(req),
      listCopilotModels: (req) => baseApi.listCopilotModels(req),
      testCopilot: withClear((req) => baseApi.testCopilot(req)),
      testGitea: withClear((req) => baseApi.testGitea(req)),
      onRunProgress: (listener) => baseApi.onRunProgress(listener),
    });
  }, [baseApi, clearIdleProgressBanner, refreshCopilotQuota]);

  useEffect(() => {
    isMountedRef.current = true;
    let cancelled = false;
    void api
      .getByokConfig()
      .then(async (savedConfig) => {
        if (cancelled || !isMountedRef.current) {
          return;
        }
        const effectiveConfig = savedConfig
          ? normalizeCopilotByokConfig(savedConfig)
          : normalizeCopilotByokConfig(DEFAULT_BYOK_CONFIG);
        if (savedConfig) {
          setByokConfig(effectiveConfig);
        }
        const [secretRes, modelsRes] = await Promise.all([
          api.getSecretStatus({ key: 'ntc:llm:github-copilot' }).catch(() => ({ configured: false })),
          api
            .listCopilotModels({
              ...(effectiveConfig.endpointUrl ? { endpointUrl: effectiveConfig.endpointUrl } : {}),
              ...(effectiveConfig.enterpriseSlug
                ? { enterpriseSlug: effectiveConfig.enterpriseSlug }
                : {}),
            })
            .catch(() => null),
        ]);
        if (!cancelled && isMountedRef.current) {
          setIsCopilotConnected(secretRes.configured);
          if (modelsRes) {
            setCopilotModelsResult(modelsRes);
          }
        }
      })
      .catch(() => undefined);
    const unsubscribe = api.onRunProgress((event) => {
      if (isMountedRef.current) {
        setLatestProgress(event);
      }
    });
    return () => {
      cancelled = true;
      isMountedRef.current = false;
      unsubscribe();
    };
  }, [api]);

  const byokTokenSummary = useMemo(
    () => buildByokTokenAvailability(byokConfig, copilotModelsResult, isCopilotConnected),
    [byokConfig, copilotModelsResult, isCopilotConnected],
  );

  const handleCopilotStateChange = useCallback(
    (state: {
      readonly isConnected?: boolean;
      readonly modelsResult?: ListCopilotModelsResult | null;
    }) => {
      if (state.isConnected !== undefined) {
        setIsCopilotConnected(state.isConnected);
      }
      if (state.modelsResult !== undefined) {
        setCopilotModelsResult(state.modelsResult);
      }
    },
    [],
  );

  function handleDraftReady(runId: string, xsdDir: string): void {
    setSelectedRunId(runId);
    setSelectedXsdDir(xsdDir);
    setApplyError(null);
    setApplyOutcome(null);
    if (
      applyingRunIdRef.current === null ||
      latestProgressRef.current?.runId !== runId ||
      latestProgressRef.current?.status === 'FAILED'
    ) {
      setLatestProgress(null);
    }
    setActiveTab('nc');
  }

  function handleStartApply(request: {
    readonly runId: string;
    readonly byokConfig: ByokConfig;
    readonly xsdDir: string;
  }): void {
    setSelectedRunId(request.runId);
    setApplyingRunId(request.runId);
    setApplyError(null);
    setApplyOutcome(null);
    setLatestProgress(null);
    setActiveTab('diff');

    void api
      .applyNc(request)
      .then((outcome) => {
        if (isMountedRef.current) {
          setApplyOutcome(outcome);
        }
      })
      .catch((err: unknown) => {
        if (isMountedRef.current) {
          setApplyError(toErrorMessage(err));
        }
      })
      .finally(() => {
        if (isMountedRef.current) {
          setApplyingRunId((prev) => (prev === request.runId ? null : prev));
        }
      });
  }

  function handleSelectTab(nextTab: NavTabId): void {
    if (
      applyingRunIdRef.current === null &&
      latestProgressRef.current &&
      (latestProgressRef.current.status === 'FAILED' ||
        latestProgressRef.current.step === 'COMPLETED')
    ) {
      setLatestProgress(null);
    }
    setActiveTab(nextTab);
  }

  function handleGoHome(): void {
    if (applyingRunIdRef.current === null) {
      setLatestProgress(null);
      setApplyError(null);
      setApplyOutcome(null);
    }
    setActiveTab('dashboard');
    setHomeResetKey((prev) => prev + 1);
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      onGoHome={handleGoHome}
      latestProgress={latestProgress}
      onDismissProgress={() => setLatestProgress(null)}
      byokTokenSummary={byokTokenSummary}
    >
      {activeTab === 'dashboard' && (
        <DashboardNts
          api={api}
          byokConfig={byokConfig}
          homeResetKey={homeResetKey}
          onDraftReady={handleDraftReady}
        />
      )}
      {activeTab === 'repos' && <RepoRegistry api={api} onGoHome={handleGoHome} />}
      {activeTab === 'nc' && (
        <NcReview
          api={api}
          runId={selectedRunId}
          xsdDir={selectedXsdDir}
          byokConfig={byokConfig}
          applyingRunId={applyingRunId}
          onRunUpdated={setSelectedRunId}
          onStartApply={handleStartApply}
          onGoHome={handleGoHome}
        />
      )}
      {activeTab === 'diff' && (
        <DiffAndPr
          api={api}
          runId={selectedRunId}
          latestProgress={latestProgress}
          applyingRunId={applyingRunId}
          applyError={applyError}
          applyOutcome={applyOutcome}
          onGoHome={handleGoHome}
        />
      )}
      {activeTab === 'settings' && (
        <SettingsByokDoctor
          api={api}
          byokConfig={byokConfig}
          onChangeConfig={setByokConfig}
          onCopilotStateChange={handleCopilotStateChange}
          onGoHome={handleGoHome}
        />
      )}
    </Layout>
  );
}
