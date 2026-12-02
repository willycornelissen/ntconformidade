import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { makeMockApi } from './mock-api.js';

describe('App Shell & Typed IPC Client', () => {
  it('UI-01: renders all 5 primary navigation views and switches tabs interactively', async () => {
    const user = userEvent.setup();
    const api = makeMockApi();

    render(<App api={api} />);

    expect(await screen.findByRole('heading', { name: /Notas Técnicas/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Repositórios/i }));
    expect(await screen.findByRole('heading', { name: /Registro de Repositórios/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Revisão NC/i }));
    expect(await screen.findByRole('heading', { name: /Revisão de NC/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Diff & PR/i }));
    expect(await screen.findByRole('heading', { name: /Conferência de Diff e PR/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /BYOK & Doctor/i }));
    expect(await screen.findByRole('heading', { name: /BYOK, Segredos e Doctor/i })).toBeInTheDocument();
  });

  it('UI-03: lifts applyNc execution so rejections during tab transition still surface in DiffAndPr', async () => {
    const user = userEvent.setup();
    const api = makeMockApi({
      checkCompliance: vi.fn(async () => ({
        run: {
          runId: 'run-lift-1',
          dfe: 'NFe' as const,
          ntId: 'NFe:2025.002:1.30',
          status: 'DRAFT' as const,
          failedStep: null,
          errorMessage: null,
          operatorName: 'Op',
          provider: 'gemini' as const,
          modelId: 'gemini-2.5-pro',
          baseCommitSha: '1'.repeat(40),
          branchName: null,
          ncJsonPath: 'NFe/NC.json',
          prUrl: null,
          tokenUsage: null,
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
        },
        nc: {
          nc_id: 'NC-1',
          nt_ref: {
            dfe: 'NFe' as const,
            nt_number: '2025.002',
            nt_version: '1.30',
            published_date: '2025-10-15',
            pdf_sha256: 'a'.repeat(64),
          },
          base_commit_sha: '1'.repeat(40),
          no_structural_gaps: false,
          items: [],
          created_at: '2026-11-19T12:00:00.000Z',
          updated_at: '2026-11-19T12:00:00.000Z',
        },
        xsdDir: '/tmp/xsd',
      })),
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/NT.pdf',
          xsdUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/XSD.zip',
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-11-19T12:00:00.000Z',
        },
      ]),
      getNc: vi.fn(async () => ({
        run: {
          runId: 'run-lift-1',
          dfe: 'NFe' as const,
          ntId: 'NFe:2025.002:1.30',
          status: 'DRAFT' as const,
          failedStep: null,
          errorMessage: null,
          operatorName: 'Op',
          provider: 'gemini' as const,
          modelId: 'gemini-2.5-pro',
          baseCommitSha: '1'.repeat(40),
          branchName: null,
          ncJsonPath: 'NFe/NC.json',
          prUrl: null,
          tokenUsage: null,
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
        },
        nc: {
          nc_id: 'NC-1',
          nt_ref: {
            dfe: 'NFe' as const,
            nt_number: '2025.002',
            nt_version: '1.30',
            published_date: '2025-10-15',
            pdf_sha256: 'a'.repeat(64),
          },
          base_commit_sha: '1'.repeat(40),
          no_structural_gaps: false,
          items: [],
          created_at: '2026-11-19T12:00:00.000Z',
          updated_at: '2026-11-19T12:00:00.000Z',
        },
        markdown: '# NC-1',
      })),
      saveNc: vi.fn(async ({ nc }) => ({
        run: {
          runId: 'run-lift-1',
          dfe: 'NFe' as const,
          ntId: 'NFe:2025.002:1.30',
          status: 'DRAFT' as const,
          failedStep: null,
          errorMessage: null,
          operatorName: 'Op',
          provider: 'gemini' as const,
          modelId: 'gemini-2.5-pro',
          baseCommitSha: '1'.repeat(40),
          branchName: null,
          ncJsonPath: 'NFe/NC.json',
          prUrl: null,
          tokenUsage: null,
          createdAt: '2026-11-19T12:00:00.000Z',
          updatedAt: '2026-11-19T12:00:00.000Z',
        },
        nc,
        markdown: '# NC-1',
      })),
      applyNc: vi.fn(async () => {
        throw new Error('RepoLock ocupado para NFe');
      }),
    });

    render(<App api={api} />);
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    await user.click(await screen.findByRole('button', { name: /Verificar conformidade/i }));
    await user.click(await screen.findByRole('button', { name: /Aplicar NC ao parser/i }));

    expect(await screen.findByRole('heading', { name: /Conferência de Diff e PR/i })).toBeInTheDocument();
    expect(await screen.findByText(/RepoLock ocupado para NFe/i)).toBeInTheDocument();
  });

  it('UI-02: subscribes to ntc:run-progress on mount and unsubscribes on unmount', async () => {
    const unsubscribe = vi.fn();
    const onRunProgress = vi.fn(() => unsubscribe);
    const api = makeMockApi({ onRunProgress });

    const { unmount } = render(<App api={api} />);
    expect(onRunProgress).toHaveBeenCalledTimes(1);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('UI-04: returns cleanly to the grouped home screen from DFe drill-down, secondary tabs, and completed runs', async () => {
    const user = userEvent.setup();
    const baseRun = {
      runId: 'run-home-1',
      dfe: 'NFe' as const,
      ntId: 'NFe:2025.002:1.30',
      status: 'DRAFT' as const,
      failedStep: null,
      errorMessage: null,
      operatorName: 'Op',
      provider: 'gemini' as const,
      modelId: 'gemini-2.5-pro',
      baseCommitSha: '1'.repeat(40),
      branchName: null,
      ncJsonPath: 'NFe/NC.json',
      prUrl: null,
      tokenUsage: null,
      createdAt: '2026-11-19T12:00:00.000Z',
      updatedAt: '2026-11-19T12:00:00.000Z',
    };
    const baseNc = {
      nc_id: 'NC-1',
      nt_ref: {
        dfe: 'NFe' as const,
        nt_number: '2025.002',
        nt_version: '1.30',
        published_date: '2025-10-15',
        pdf_sha256: 'a'.repeat(64),
      },
      base_commit_sha: '1'.repeat(40),
      no_structural_gaps: false,
      items: [],
      created_at: '2026-11-19T12:00:00.000Z',
      updated_at: '2026-11-19T12:00:00.000Z',
    };

    const api = makeMockApi({
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/NT.pdf',
          xsdUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/XSD.zip',
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-11-19T12:00:00.000Z',
        },
      ]),
      checkCompliance: vi.fn(async () => ({
        run: baseRun,
        nc: baseNc,
        xsdDir: '/tmp/xsd',
      })),
      getNc: vi.fn(async () => ({
        run: baseRun,
        nc: baseNc,
        markdown: '# NC-1',
      })),
      saveNc: vi.fn(async ({ nc }) => ({
        run: baseRun,
        nc,
        markdown: '# NC-1',
      })),
      applyNc: vi.fn(async () => ({
        run: {
          ...baseRun,
          status: 'PR_OPENED' as const,
          branchName: 'nc/nfe-nt-2025.002-v1.30',
          prUrl: 'https://gitea.local/pr/1',
        },
        patchFilePath: '/tmp/run-home-1.patch',
        prUrl: 'https://gitea.local/pr/1',
        mavenResult: {
          passed: true,
          classification: 'PASSED' as const,
          summary: 'BUILD SUCCESS',
          failedTestClasses: [],
          sanitizedLog: 'BUILD SUCCESS',
          surefireSummary: { total: 1, errors: 0, failures: 0, skipped: 0, failedClasses: [] },
        },
      })),
    });

    render(<App api={api} />);
    expect(screen.queryByRole('button', { name: 'Tela Inicial' })).not.toBeInTheDocument();

    // 1) Drill into NFe card, then click "Voltar à Tela Inicial" and also "Notas Técnicas" tab to reset to grouped DFe view
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas — NFe/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Voltar à Tela Inicial' }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas por Documento Fiscal/i })).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas — NFe/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Notas Técnicas' }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas por Documento Fiscal/i })).toBeInTheDocument();

    // 2) Navigate to Repositórios and return via "Voltar à Tela Inicial"
    await user.click(screen.getByRole('button', { name: /Repositórios/i }));
    expect(await screen.findByRole('heading', { name: /Registro de Repositórios/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Voltar à Tela Inicial' }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas por Documento Fiscal/i })).toBeInTheDocument();

    // 3) Run compliance check -> apply NC -> return from completion banner
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    await user.click(await screen.findByRole('button', { name: /Verificar conformidade/i }));
    await user.click(await screen.findByRole('button', { name: /Aplicar NC ao parser/i }));
    await user.click(await screen.findByRole('button', { name: 'Concluir e voltar à Tela Inicial' }));
    expect(await screen.findByRole('heading', { name: /Notas Técnicas por Documento Fiscal/i })).toBeInTheDocument();
  });

  it('UI-05: restores persisted GitHub Copilot BYOK config on mount and forwards it to checkCompliance', async () => {
    const user = userEvent.setup();
    const persistedCopilot = {
      provider: 'github-copilot' as const,
      modelId: 'gpt-4o',
      operatorName: 'Willy',
      secretKeyRef: 'ntc:llm:github-copilot' as const,
      authMode: 'copilot-oauth-device' as const,
    };
    const checkCompliance = vi.fn(async () => ({
      run: {
        runId: 'run-cop-1',
        dfe: 'NFe' as const,
        ntId: 'NFe:2025.002:1.30',
        status: 'DRAFT' as const,
        failedStep: null,
        errorMessage: null,
        operatorName: 'Willy',
        provider: 'github-copilot' as const,
        modelId: 'gpt-4o',
        baseCommitSha: '1'.repeat(40),
        branchName: null,
        ncJsonPath: 'NFe/NC.json',
        prUrl: null,
        tokenUsage: null,
        createdAt: '2026-11-19T12:00:00.000Z',
        updatedAt: '2026-11-19T12:00:00.000Z',
      },
      nc: {
        nc_id: 'NC-1',
        nt_ref: {
          dfe: 'NFe' as const,
          nt_number: '2025.002',
          nt_version: '1.30',
          published_date: '2025-10-15',
          pdf_sha256: 'a'.repeat(64),
        },
        base_commit_sha: '1'.repeat(40),
        no_structural_gaps: false,
        items: [],
        created_at: '2026-11-19T12:00:00.000Z',
        updated_at: '2026-11-19T12:00:00.000Z',
      },
      xsdDir: '/tmp/xsd',
    }));

    const api = makeMockApi({
      getByokConfig: vi.fn(async () => persistedCopilot),
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: null,
          xsdUrl: null,
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-11-19T12:00:00.000Z',
        },
      ]),
      checkCompliance,
    });

    render(<App api={api} />);
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    await user.click(await screen.findByRole('button', { name: /Verificar conformidade/i }));

    expect(checkCompliance).toHaveBeenCalledWith(
      expect.objectContaining({
        byokConfig: persistedCopilot,
      }),
    );
  });

  it('UI-07: coerces legacy non-Copilot BYOK config to GitHub Copilot OAuth subscription for NT compliance checks', async () => {
    const user = userEvent.setup();
    const checkCompliance = vi.fn(async () => ({
      run: {
        runId: 'run-cop-coerce-1',
        dfe: 'NFe' as const,
        ntId: 'NFe:2025.002:1.30',
        status: 'DRAFT' as const,
        failedStep: null,
        errorMessage: null,
        operatorName: 'Willy',
        provider: 'github-copilot' as const,
        modelId: 'gpt-4.1',
        baseCommitSha: '1'.repeat(40),
        branchName: null,
        ncJsonPath: 'NFe/NC.json',
        prUrl: null,
        tokenUsage: null,
        createdAt: '2026-11-19T12:00:00.000Z',
        updatedAt: '2026-11-19T12:00:00.000Z',
      },
      nc: {
        nc_id: 'NC-1',
        nt_ref: {
          dfe: 'NFe' as const,
          nt_number: '2025.002',
          nt_version: '1.30',
          published_date: '2025-10-15',
          pdf_sha256: 'a'.repeat(64),
        },
        base_commit_sha: '1'.repeat(40),
        no_structural_gaps: false,
        items: [],
        created_at: '2026-11-19T12:00:00.000Z',
        updated_at: '2026-11-19T12:00:00.000Z',
      },
      xsdDir: '/tmp/xsd',
    }));

    const api = makeMockApi({
      getByokConfig: vi.fn(async () => ({
        provider: 'gemini' as const,
        modelId: 'gemini-3.1-pro-preview',
        operatorName: 'Willy',
        secretKeyRef: 'ntc:llm:gemini',
      })),
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: null,
          xsdUrl: null,
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-11-19T12:00:00.000Z',
        },
      ]),
      checkCompliance,
    });

    render(<App api={api} />);
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    await user.click(await screen.findByRole('button', { name: /Verificar conformidade/i }));

    expect(checkCompliance).toHaveBeenCalledWith(
      expect.objectContaining({
        byokConfig: {
          provider: 'github-copilot',
          modelId: 'gpt-4.1',
          operatorName: 'Willy',
          secretKeyRef: 'ntc:llm:github-copilot',
          authMode: 'copilot-oauth-device',
        },
      }),
    );
  });

  it('UI-06: clicking "Revisar NC" on an already-verified NT opens NcReview directly without calling checkCompliance', async () => {
    const user = userEvent.setup();
    const checkCompliance = vi.fn();
    const existingRun = {
      runId: 'run-existing-nc-1',
      dfe: 'NFe' as const,
      ntId: 'NFe:2025.002:1.30',
      status: 'DRAFT' as const,
      failedStep: null,
      errorMessage: null,
      operatorName: 'Op',
      provider: 'gemini' as const,
      modelId: 'gemini-2.5-pro',
      baseCommitSha: '1'.repeat(40),
      branchName: null,
      ncJsonPath: 'NFe/NC-2025.002-v1.30.json',
      prUrl: null,
      tokenUsage: null,
      createdAt: '2026-11-19T12:00:00.000Z',
      updatedAt: '2026-11-19T12:00:00.000Z',
    };
    const existingNc = {
      nc_id: 'NC-2025.002-v1.30',
      nt_ref: {
        dfe: 'NFe' as const,
        nt_number: '2025.002',
        nt_version: '1.30',
        published_date: '2025-10-15',
        pdf_sha256: 'a'.repeat(64),
      },
      base_commit_sha: '1'.repeat(40),
      no_structural_gaps: false,
      items: [],
      created_at: '2026-11-19T12:00:00.000Z',
      updated_at: '2026-11-19T12:00:00.000Z',
    };

    const api = makeMockApi({
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/NT.pdf',
          xsdUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/XSD.zip',
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-11-19T12:00:00.000Z',
        },
      ]),
      listRuns: vi.fn(async () => [existingRun]),
      getNc: vi.fn(async () => ({
        run: existingRun,
        nc: existingNc,
        markdown: '# NC-2025.002-v1.30',
      })),
      checkCompliance,
    });

    render(<App api={api} />);
    await user.click(await screen.findByRole('button', { name: /^NFe\b/i }));
    expect(screen.getByText('Verificada')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Revisar NC$/i }));

    expect(
      await screen.findByRole('heading', { name: /Revisão de NC — NC-2025\.002-v1\.30/i }),
    ).toBeInTheDocument();
    expect(checkCompliance).not.toHaveBeenCalled();
  });

  it('UI-08: displays available LLM token capacity and Copilot quota on the BYOK navigation button', async () => {
    const api = makeMockApi({
      getByokConfig: vi.fn(async () => ({
        provider: 'github-copilot' as const,
        modelId: 'gpt-4.1',
        operatorName: 'Willy',
        secretKeyRef: 'ntc:llm:github-copilot' as const,
        authMode: 'copilot-oauth-device' as const,
      })),
      getSecretStatus: vi.fn(async ({ key }) => ({
        configured: key === 'ntc:llm:github-copilot',
      })),
      listCopilotModels: vi.fn(async () => ({
        models: [
          {
            id: 'gpt-4.1',
            name: 'GPT-4.1',
            vendor: 'OpenAI',
            source: 'subscription' as const,
            limits: {
              maxContextWindowTokens: 128000,
              maxPromptTokens: 111616,
              maxOutputTokens: 16384,
            },
          },
        ],
        source: 'subscription' as const,
        warning: null,
        quota: {
          plan: 'individual',
          premiumInteractions: {
            entitlement: 300,
            remaining: 240,
            percentRemaining: 80,
            unlimited: false,
          },
        },
      })),
    });

    render(<App api={api} />);

    const byokButton = await screen.findByRole('button', { name: /BYOK & Doctor/i });
    expect(await screen.findByText('111,6k tok · 240/300')).toBeInTheDocument();
    expect(byokButton).toHaveAttribute('title', expect.stringContaining('111.616'));
    expect(byokButton).toHaveAttribute('title', expect.stringContaining('128.000'));
    expect(byokButton).toHaveAttribute('title', expect.stringContaining('240/300'));
  });

  it('UI-09: clears a FAILED progress banner when invoking a subsequent action or dismissing it', async () => {
    const user = userEvent.setup();
    const progressHolder: { listener: ((event: import('@ntc/core').RunProgressEvent) => void) | null } = {
      listener: null,
    };
    const syncSvrs = vi.fn(async () => []);

    const api = makeMockApi({
      syncSvrs,
      onRunProgress: vi.fn((listener) => {
        progressHolder.listener = listener;
        return () => {
          progressHolder.listener = null;
        };
      }),
    });

    render(<App api={api} />);
    await screen.findByRole('heading', { name: /Notas Técnicas/i });

    act(() => {
      progressHolder.listener?.({
        runId: 'run-fail-banner-1',
        dfe: 'NFe',
        ntId: 'NFe:2026.001:1.00',
        step: 'FAILED',
        status: 'FAILED',
        message: 'Falha ao validar XSD',
        timestamp: '2026-12-01T10:45:00.000Z',
      });
    });

    expect(await screen.findByText(/Falha ao validar XSD/i)).toBeInTheDocument();

    // Invoking a subsequent action clears the previous failure banner
    await user.click(screen.getByRole('button', { name: /Sincronizar SVRS/i }));
    expect(syncSvrs).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Falha ao validar XSD/i)).not.toBeInTheDocument();

    // Re-emit error and verify manual dismiss button also clears it
    act(() => {
      progressHolder.listener?.({
        runId: 'run-fail-banner-2',
        dfe: 'NFe',
        ntId: 'NFe:2026.001:1.00',
        step: 'FAILED',
        status: 'FAILED',
        message: 'Erro temporário de rede',
        timestamp: '2026-12-01T10:46:00.000Z',
      });
    });
    expect(await screen.findByText(/Erro temporário de rede/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Fechar aviso/i }));
    expect(screen.queryByText(/Erro temporário de rede/i)).not.toBeInTheDocument();
  });

  it('UI-10: automatically refreshes Copilot quota on the BYOK button after checkCompliance and applyNc', async () => {
    const user = userEvent.setup();
    let remaining = 240;
    const baseRun = {
      runId: 'run-quota-1',
      dfe: 'NFe' as const,
      ntId: 'NFe:2025.002:1.30',
      status: 'DRAFT' as const,
      failedStep: null,
      errorMessage: null,
      operatorName: 'Willy',
      provider: 'github-copilot' as const,
      modelId: 'gpt-4.1',
      baseCommitSha: '1'.repeat(40),
      branchName: null,
      ncJsonPath: 'NFe/NC.json',
      prUrl: null,
      tokenUsage: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };
    const baseNc = {
      nc_id: 'NC-QUOTA-1',
      nt_ref: {
        dfe: 'NFe' as const,
        nt_number: '2025.002',
        nt_version: '1.30',
        published_date: '2025-10-15',
        pdf_sha256: 'a'.repeat(64),
      },
      base_commit_sha: '1'.repeat(40),
      no_structural_gaps: false,
      items: [],
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
    };

    const api = makeMockApi({
      getByokConfig: vi.fn(async () => ({
        provider: 'github-copilot' as const,
        modelId: 'gpt-4.1',
        operatorName: 'Willy',
        secretKeyRef: 'ntc:llm:github-copilot' as const,
        authMode: 'copilot-oauth-device' as const,
      })),
      getSecretStatus: vi.fn(async ({ key }) => ({
        configured: key === 'ntc:llm:github-copilot',
      })),
      listCopilotModels: vi.fn(async () => ({
        models: [
          {
            id: 'gpt-4.1',
            name: 'GPT-4.1',
            vendor: 'OpenAI',
            source: 'subscription' as const,
            limits: {
              maxContextWindowTokens: 128000,
              maxPromptTokens: 111616,
              maxOutputTokens: 16384,
            },
          },
        ],
        source: 'subscription' as const,
        warning: null,
        quota: {
          plan: 'individual',
          premiumInteractions: {
            entitlement: 300,
            remaining,
            percentRemaining: Math.round((remaining / 300) * 100),
            unlimited: false,
          },
        },
      })),
      listNts: vi.fn(async () => [
        {
          id: 'NFe:2025.002:1.30',
          dfe: 'NFe' as const,
          ntNumber: '2025.002',
          ntVersion: '1.30',
          publishedDate: '2025-10-15',
          homologDate: null,
          prodDate: null,
          pdfUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/NT.pdf',
          xsdUrl: 'https://dfe-portal.svrs.rs.gov.br/Nfe/XSD.zip',
          pdfSha256: 'a'.repeat(64),
          sourceStatus: 'DOWNLOADED' as const,
          fetchedAt: '2026-12-01T10:00:00.000Z',
        },
      ]),
      checkCompliance: vi.fn(async () => {
        remaining -= 1;
        return { run: baseRun, nc: baseNc, xsdDir: '/tmp/xsd' };
      }),
      getNc: vi.fn(async () => ({ run: baseRun, nc: baseNc, markdown: '# NC-QUOTA-1', xsdDir: '/tmp/xsd' })),
      saveNc: vi.fn(async () => ({ run: baseRun, nc: baseNc, markdown: '# NC-QUOTA-1', xsdDir: '/tmp/xsd' })),
      applyNc: vi.fn(async () => {
        remaining -= 1;
        return {
          run: { ...baseRun, status: 'PR_OPENED' as const },
          patchFilePath: null,
          prUrl: 'https://gitea.local/pr/1',
          mavenResult: null,
        };
      }),
    });

    render(<App api={api} />);
    expect(await screen.findByText('111,6k tok · 240/300')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^NFe\b/i }));
    await user.click(await screen.findByRole('button', { name: /Verificar conformidade/i }));
    expect(await screen.findByText('111,6k tok · 239/300')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /Aplicar NC ao parser/i }));
    expect(await screen.findByText('111,6k tok · 238/300')).toBeInTheDocument();
  });
});
