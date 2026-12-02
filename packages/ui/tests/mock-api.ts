import { vi } from 'vitest';
import type { NtcDesktopApi } from '@ntc/core';
import { CURATED_COPILOT_MODELS } from '../src/api/helpers.js';

export function makeMockApi(overrides: Partial<NtcDesktopApi> = {}): NtcDesktopApi {
  return {
    syncSvrs: vi.fn(async () => []),
    listNts: vi.fn(async () => []),
    viewNt: vi.fn(async (req) => ({ ntId: req.ntId, pdfPath: '/tmp/nt.pdf', pdfBase64: 'JVBERi0xLjQK' })),
    openParser: vi.fn(async (req) => ({
      dfe: req.dfe,
      url: `https://gitea.apps.ticio.fazenda.mg.gov.br/Integracao/${req.dfe.toLowerCase()}-parser`,
      opened: true,
    })),
    importManualNt: vi.fn(async () => {
      throw new Error('not mocked');
    }),
    listRepos: vi.fn(async () => []),
    saveRepo: vi.fn(async (repo) => repo),
    listRuns: vi.fn(async () => []),
    runDoctor: vi.fn(async () => ({ ok: true, checkedAt: '2026-11-19T12:00:00.000Z', checks: [] })),
    checkCompliance: vi.fn(async () => {
      throw new Error('not mocked');
    }),
    getNc: vi.fn(async () => {
      throw new Error('not mocked');
    }),
    saveNc: vi.fn(async () => {
      throw new Error('not mocked');
    }),
    applyNc: vi.fn(async () => {
      throw new Error('not mocked');
    }),
    getPendingGate: vi.fn(async () => null),
    confirmPreBuildDiff: vi.fn(async () => ({ acknowledged: true })),
    openPr: vi.fn(async () => ({ acknowledged: true })),
    setSecret: vi.fn(async () => ({ configured: true })),
    getSecretStatus: vi.fn(async () => ({ configured: false })),
    getByokConfig: vi.fn(async () => null),
    saveByokConfig: vi.fn(async (cfg) => cfg),
    startCopilotAuth: vi.fn(async () => ({
      deviceCode: 'dev-code-mock',
      userCode: 'MOCK-1234',
      verificationUri: 'https://github.com/login/device',
      expiresIn: 900,
      interval: 1,
    })),
    pollCopilotAuth: vi.fn(async () => ({ status: 'pending' as const })),
    listCopilotModels: vi.fn(async () => ({
      models: [...CURATED_COPILOT_MODELS],
      source: 'curated' as const,
      warning: null,
    })),
    testCopilot: vi.fn(async () => ({
      ok: true,
      target: 'github-copilot' as const,
      checkedAt: '2026-11-27T12:00:00.000Z',
      latencyMs: 42,
      summary: 'GitHub Copilot operacional (gpt-4.1)',
      details: 'Tokens: 15',
      steps: [{ name: 'Inferência no modelo gpt-4.1', ok: true, message: 'OK' }],
    })),
    testGitea: vi.fn(async () => ({
      ok: true,
      target: 'gitea' as const,
      checkedAt: '2026-11-27T12:00:00.000Z',
      latencyMs: 28,
      summary: 'Gitea operacional',
      details: 'Usuário: dev',
      steps: [{ name: 'Autenticação API Gitea', ok: true, message: 'OK' }],
    })),
    onRunProgress: vi.fn(() => () => undefined),
    ...overrides,
  };
}
