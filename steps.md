# Passo a Passo: Da Escolha do Documento Fiscal até a Publicação do PR

Este guia descreve o fluxo completo de operação do **NT Conformidade (SEF/MG)**, desde a seleção do documento fiscal até a publicação do Pull Request no repositório do parser no Gitea (assumindo que as abas **BYOK & Doctor** e **Repositórios** já estejam configuradas).

---

## 1. Seleção do Documento Fiscal e Catálogo de NTs (`Notas Técnicas`)

1. Na tela inicial em [DashboardNts.tsx](packages/ui/src/pages/DashboardNts.tsx), clique em **Sincronizar SVRS** (opcional, para atualizar a lista online do portal SVRS) e selecione o card do documento fiscal desejado (`NFe`, `BPe`, `MDFe`, `CTe`, `NF3e`, `NFCom`, `GTVe` ou `NFCe`).
2. Na tabela de Notas Técnicas do DFe escolhido:
   - Se a NT ainda não estiver no catálogo ou se precisar carregar artefatos offline, clique em **Importar NT Manual** e informe o par `PDF + ZIP/XSD`.
   - Localize a NT desejada e clique em **Verificar conformidade** (ou **Revisar NC** / **Reverificar**, caso já exista uma NC gerada).

---

## 2. Análise Determinística e Geração do Rascunho de NC (`Fase A`)

Ao acionar **Verificar conformidade**, o `ComplianceOrchestrator.generateDraftNc` ([compliance-orchestrator.ts](packages/core/src/orchestrator/compliance-orchestrator.ts)) executa automaticamente:

1. **Download e extração do PDF (`SVRS_SYNC` / `PDF_EXTRACT`)**: baixa (ou lê do cache) o PDF/XSD da NT e extrai os segmentos por páginas com `pdfjs-dist`.
2. **Espelho Git e Worktree de inspeção (`MIRROR_SYNC`)**: atualiza o clone bare local do parser e cria um worktree temporário destacado no `base_commit_sha` da branch base (`main`).
3. **Oráculo `XSD × AST` (`ORACLE_DIFF`)**: executa `xsd-oracle.jar` (`extract-xsd` e `extract-java-ast`) e calcula o diff estrutural determinístico (`MISSING_TAG`, `CARDINALITY_MISMATCH`, `TYPE_MISMATCH`).
4. **Síntese da NC via BYOK (`LLM_CHECK`)**: aplica o filtro DLP (bloqueando `test-files/**` e redigindo dados sensíveis), envia os achados ao provedor LLM configurado e grava `NC-<NT>-v<versão>.json` e o preview `NC-<NT>-v<versão>.md` com status `DRAFT`.

---

## 3. Revisão Humana da Nota de Conformidade (`Revisão NC`)

A interface abre automaticamente a aba [NcReview.tsx](packages/ui/src/pages/NcReview.tsx):

1. Revise cada item e defina o combo **Decisão**:
   - `APPROVE`: aprova o item para geração de patch.
   - `EDIT`: mantém o item acionável incorporando instruções do campo **Notas do operador** (`editedNotes`).
   - `SKIP`: ignora o item na geração de patch.
2. Se houver algum item `SHARED_XML_PARSER_BLOCKER`, marque-o como `SKIP` (ou resolva a dependência antes), pois bloqueios ativos impedem a aplicação.
3. Se `no_structural_gaps` for `true`, marque o checkbox **Confirmo que não há lacunas estruturais na NT analisada**.
4. Confira ou preencha o **Diretório XSD para validação** (quando aplicável) e, se desejar persistir antes de continuar, clique em **Salvar Revisão**.
5. Clique em **Aplicar NC ao parser** *(se a execução anterior tiver terminado em `FAILED`, `TESTED` ou `PR_OPENED`, o sistema cria automaticamente uma nova execução em `DRAFT` preservando o histórico)*.

---

## 4. Geração do Patch e Validações Pré-Build (`Fase B` — Início)

Ao iniciar `approveAndRunCompliance` ([compliance-orchestrator.ts](packages/core/src/orchestrator/compliance-orchestrator.ts)):

1. **Verificações iniciais (`STALENESS_CHECK`)**: confirma que `base_commit_sha` (head remoto do Gitea) e `pdf_sha256` não estão defasados. *(Se `no_structural_gaps` + confirmação estiverem marcados, encerra aqui em `TESTED` sem gerar patch.)*
2. **Trava e Worktree isolado (`WORKTREE_PREP`)**: adquire o `repo_locks` para o DFe, transiciona para `APPROVED` e cria a branch `nc/<dfe>-nt-<num>-v<ver>` em um worktree isolado.
3. **Patch BYOK e Guardrails (`PATCH_APPLY` / `PATCH_GUARDRAILS`)**: o LLM gera edições Java (`domain`, `mapper`, `table`, `Default*TableParser`, `src/test/java/*Test.java`) e XMLs sintéticos (`src/test/resources/synthetic/*.xml`), validados contra Java 8, regras de segurança e `xsd-oracle validate-xml`.

---

## 5. Conferência Pré-Build e Execução do `mvn test` (`Diff & PR`)

Na aba [DiffAndPr.tsx](packages/ui/src/pages/DiffAndPr.tsx):

1. **Portão 1 — Conferência Pré-Build (`PRE_BUILD_DIFF_REVIEW`)**: inspecione o diff unificado (e eventuais alertas caso haja código não estritamente declarativo) e clique em **Aprovar Diff Pré-Build** (ou **Rejeitar Diff** para abortar).
2. **Testes Maven (`MAVEN_TEST`)**: o `HostMavenRunner` executa `mvn test` no worktree isolado com ambiente sanitizado.
   - Em caso de falha de compilação ou teste sintético, o loop `PATCH_REPAIR` solicita reparo ao provedor BYOK e reapresenta o diff pré-build por até **3 tentativas**.
3. Quando o `mvn test` passa, o `.patch` é exportado para `NTC_DATA_DIR/artifacts/<runId>.patch` e o status passa para `TESTED`.

---

## 6. Confirmação Final e Publicação do Pull Request (`GIT_PUSH_PR`)

1. **Portão 2 — Resultado Maven & Surefire (`PR_REVIEW`)**: revise o resumo do Surefire e o caminho do `.patch` gerado.
2. Clique em **Abrir PR no Gitea** (ou **Manter apenas .patch local**, caso queira apenas o artefato offline sem push):
   - O `WorktreeManager` realiza commit e push da branch via `GIT_ASKPASS` efêmero (usando o PAT do cofre `SafeStorage`).
   - O `GiteaAdapter` cria o Pull Request via REST API v1 do Gitea usando o Markdown da NC (`renderNcMarkdown`) como corpo do PR.
   - O status passa para **`PR_OPENED`**, exibindo o link do PR e o botão **Concluir e voltar à Tela Inicial**.
