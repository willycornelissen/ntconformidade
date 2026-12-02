import type { LlmComplianceAnalysisInput, LlmPatchRequest } from '../ports/interfaces.js';

const CHARS_PER_TOKEN_ESTIMATE = 3;
const COMPACTION_SAFETY_MARGIN_CHARS = 512;

/** Estimates token count conservatively (Portuguese + XML + Java density) before LLM calls. */
export function estimatePromptTokens(systemPrompt: string, userPrompt: string): number {
  const totalChars = systemPrompt.length + userPrompt.length;
  return totalChars === 0 ? 0 : Math.ceil(totalChars / CHARS_PER_TOKEN_ESTIMATE);
}

/** Extracts structured JSON from optional fenced markdown or surrounding prose safely. */
export function extractJsonFromLlmText(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  const candidate = fencedMatch?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        // Falls through to explicit domain error
      }
    }
    throw new Error('Conteúdo retornado pelo LLM não contém JSON estruturado válido');
  }
}

function truncateAtLineBoundary(text: string, maxChars: number, marker: string): string {
  if (maxChars <= 0) {
    return '';
  }
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= marker.length) {
    return text.slice(0, maxChars);
  }
  const available = maxChars - marker.length;
  const slice = text.slice(0, available);
  const lastNewline = slice.lastIndexOf('\n');
  const cut = lastNewline > available * 0.5 ? slice.slice(0, lastNewline) : slice;
  return `${cut}${marker}`;
}

function formatJavaContextFiles(
  files: ReadonlyArray<{ readonly filePath: string; readonly content: string }>,
  charBudget?: number,
): string {
  if (charBudget === undefined) {
    return files
      .map((file) => `### Arquivo: ${file.filePath}\n\`\`\`java\n${file.content}\n\`\`\``)
      .join('\n\n');
  }
  if (files.length === 0 || charBudget <= 80) {
    return files.length === 0
      ? ''
      : `[... ${files.length} arquivos Java omitidos por limite de tokens ...]`;
  }

  const blocks: string[] = [];
  let usedChars = 0;
  let omittedCount = 0;
  const minPerFileBudget = 400;
  const defaultPerFileCap = Math.max(
    minPerFileBudget,
    Math.floor(charBudget / Math.min(files.length, 6)),
  );

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    const header = `### Arquivo: ${file.filePath}\n\`\`\`java\n`;
    const footer = '\n```';
    const fullBlock = `${header}${file.content}${footer}`;
    const remaining = charBudget - usedChars - (blocks.length > 0 ? 2 : 0);

    if (remaining < header.length + footer.length + 120) {
      omittedCount = files.length - i;
      break;
    }

    let block = fullBlock;
    if (fullBlock.length > remaining || (files.length > 4 && fullBlock.length > defaultPerFileCap)) {
      const targetLen = Math.min(remaining, Math.max(defaultPerFileCap, Math.floor(remaining * 0.6)));
      const contentBudget = Math.max(80, targetLen - header.length - footer.length);
      const trimmedContent = truncateAtLineBoundary(
        file.content,
        contentBudget,
        '\n// [... arquivo truncado por limite de tokens ...]',
      );
      block = `${header}${trimmedContent}${footer}`;
    }

    if (block.length > remaining) {
      omittedCount = files.length - i;
      break;
    }
    blocks.push(block);
    usedChars += block.length + (blocks.length > 1 ? 2 : 0);
  }

  if (omittedCount > 0) {
    blocks.push(`[... ${omittedCount} arquivos Java adicionais omitidos por limite de tokens ...]`);
  }
  return blocks.join('\n\n');
}

function buildCompactDiffSummary(
  findings: LlmComplianceAnalysisInput['diffFindings'],
  charBudget?: number,
): string {
  if (findings.length === 0) {
    return 'Nenhum gap estrutural detectado pelo oracle determinístico XSD × AST.';
  }
  if (charBudget === undefined) {
    return JSON.stringify(findings, null, 2);
  }
  const compactAll = JSON.stringify(findings);
  if (compactAll.length <= charBudget) {
    return compactAll;
  }
  const kept: unknown[] = [];
  let len = 2; // []
  for (const item of findings) {
    const encoded = JSON.stringify(item);
    const nextLen = len + (kept.length > 0 ? 1 : 0) + encoded.length;
    if (nextLen + 100 > charBudget) {
      break;
    }
    kept.push(item);
    len = nextLen;
  }
  if (kept.length === 0) {
    return truncateAtLineBoundary(compactAll, charBudget, '... [truncado]');
  }
  return `${JSON.stringify(kept)}\n[... ${findings.length - kept.length} de ${findings.length} achados XSD×AST omitidos por limite de tokens ...]`;
}

function extractFindingKeywords(findings: LlmComplianceAnalysisInput['diffFindings']): string[] {
  const keywords = new Set<string>();
  for (const finding of findings) {
    const parts = finding.tagPath.split('.').filter(Boolean);
    for (const part of parts.slice(-2)) {
      const clean = part.toLowerCase();
      if (clean.length >= 3) {
        keywords.add(clean);
      }
    }
  }
  return [...keywords];
}

function buildCompactPdfText(
  segments: LlmComplianceAnalysisInput['pdf']['segments'],
  findingKeywords: readonly string[],
  charBudget?: number,
): string {
  const formatSegment = (
    segment: LlmComplianceAnalysisInput['pdf']['segments'][number],
    textOverride?: string,
  ): string =>
    `### ${segment.title} (pp. ${segment.pageStart}-${segment.pageEnd}${
      segment.xmlGroupHint ? `, grupo=${segment.xmlGroupHint}` : ''
    })\n${textOverride ?? segment.citedText}`;

  if (charBudget === undefined) {
    return segments.map((s) => formatSegment(s)).join('\n\n');
  }

  const full = segments.map((s) => formatSegment(s)).join('\n\n');
  if (full.length <= charBudget) {
    return full;
  }
  if (segments.length === 0 || charBudget <= 80) {
    return '[... conteúdo da NT omitido por limite de tokens ...]';
  }

  const scored = segments.map((segment, index) => {
    let score = index === 0 || segment.title === 'GENERAL' ? 3 : 0;
    const hay = `${segment.title} ${segment.xmlGroupHint ?? ''} ${segment.citedText}`.toLowerCase();
    for (const kw of findingKeywords) {
      if (segment.xmlGroupHint?.toLowerCase().includes(kw)) {
        score += 10;
      } else if (hay.includes(kw)) {
        score += 2;
      }
    }
    return { index, segment, score };
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));

  const selected: Array<{ index: number; text: string }> = [];
  let usedChars = 0;
  const omissionReserve = 96;
  const usableBudget = Math.max(0, charBudget - omissionReserve);

  for (const entry of scored) {
    const remaining = usableBudget - usedChars - (selected.length > 0 ? 2 : 0);
    if (remaining < 160) {
      break;
    }
    const header = `### ${entry.segment.title} (pp. ${entry.segment.pageStart}-${entry.segment.pageEnd}${
      entry.segment.xmlGroupHint ? `, grupo=${entry.segment.xmlGroupHint}` : ''
    })\n`;
    const fullText = `${header}${entry.segment.citedText}`;
    if (fullText.length <= remaining) {
      selected.push({ index: entry.index, text: fullText });
      usedChars += fullText.length + (selected.length > 1 ? 2 : 0);
    } else {
      const trimmedBody = truncateAtLineBoundary(
        entry.segment.citedText,
        remaining - header.length,
        '\n[... trecho omitido por limite de tokens ...]',
      );
      if (trimmedBody.length > 0) {
        const block = `${header}${trimmedBody}`;
        selected.push({ index: entry.index, text: block });
        usedChars += block.length + (selected.length > 1 ? 2 : 0);
      }
      break;
    }
  }

  selected.sort((a, b) => a.index - b.index);
  const parts = selected.map((item) => item.text);
  const omittedSegments = segments.length - selected.length;
  if (omittedSegments > 0) {
    parts.push(`[... ${omittedSegments} segmentos adicionais da NT omitidos por limite de tokens ...]`);
  }
  return parts.join('\n\n');
}

/** Builds structured system/user prompts for compliance analysis producing an `NcDocument` JSON. */
export function buildComplianceAnalysisPrompt(
  input: LlmComplianceAnalysisInput,
  maxPromptTokens?: number,
): {
  readonly systemPrompt: string;
  readonly userPrompt: string;
} {
  const systemPrompt = [
    'Você é um arquiteto Java sênior especialista em documentos fiscais eletrônicos (SEFAZ/SVRS).',
    'Responda EXCLUSIVAMENTE com um objeto JSON válido com os campos obrigatórios:',
    'nc_id, nt_ref { dfe, nt_number, nt_version, published_date, pdf_sha256 }, base_commit_sha, no_structural_gaps,',
    'items [{ id, category (STRUCTURAL_MAPPER|STRUCTURAL_DTO|STRUCTURAL_TABLE|SHARED_XML_PARSER_BLOCKER|SEMANTIC_RULE_INFO_ONLY),',
    'decision (APPROVE|SKIP|EDIT), title, description, tagPath (string|null),',
    'targetPackage ("mapper"|"domain"|"table"|"xml-parser"|"none"|null), targetClass (string|null),',
    'diffKind ("MISSING_TAG"|"CARDINALITY_MISMATCH"|"TYPE_MISMATCH"|null),',
    'pdfCitations (string[]), suggestedChange (string|null), editedNotes (string|null), blockerReason (string|null) }],',
    'created_at (ISO 8601 UTC com Z), updated_at (ISO 8601 UTC com Z).',
    'Para itens SEMANTIC_RULE_INFO_ONLY use targetPackage="none" e diffKind=null.',
    'Inclua citações no formato "p. N" em pdfCitations para toda evidência extraída da NT.',
  ].join(' ');

  const staticHeaderSections = [
    `## Repositório Alvo\nDFE: ${input.repo.dfe} (${input.repo.repoSlug})\nCommit base: ${input.baseCommitSha}`,
    `Pacotes: base=${input.repo.basePackage}, domain=${input.repo.domainPackage}, mapper=${input.repo.mapperPackage}, table=${input.repo.tablePackage}, parser=${input.repo.parserPackage}`,
    `## Nota Técnica\nID: ${input.nt.id}\nNT ${input.nt.ntNumber} v${input.nt.ntVersion} (${input.nt.publishedDate})\nPDF SHA-256: ${input.pdf.pdfSha256}`,
  ].join('\n\n');

  let diffBudget: number | undefined;
  let pdfBudget: number | undefined;
  let javaBudget: number | undefined;

  if (maxPromptTokens !== undefined) {
    const totalCharBudget = maxPromptTokens * CHARS_PER_TOKEN_ESTIMATE;
    const sectionLabelsOverhead = 140;
    const remaining = Math.max(
      0,
      totalCharBudget -
        systemPrompt.length -
        staticHeaderSections.length -
        sectionLabelsOverhead -
        COMPACTION_SAFETY_MARGIN_CHARS,
    );
    diffBudget = Math.floor(remaining * 0.35);
    const afterDiffHint = Math.max(0, remaining - Math.min(diffBudget, JSON.stringify(input.diffFindings).length));
    pdfBudget = Math.floor(afterDiffHint * 0.6);
    javaBudget = Math.max(0, remaining - Math.min(diffBudget, JSON.stringify(input.diffFindings).length) - pdfBudget);
  }

  const diffSummary = buildCompactDiffSummary(input.diffFindings, diffBudget);
  if (maxPromptTokens !== undefined && pdfBudget !== undefined && javaBudget !== undefined) {
    const totalCharBudget = maxPromptTokens * CHARS_PER_TOKEN_ESTIMATE;
    const actualRemaining = Math.max(
      0,
      totalCharBudget -
        systemPrompt.length -
        staticHeaderSections.length -
        diffSummary.length -
        140 -
        COMPACTION_SAFETY_MARGIN_CHARS,
    );
    pdfBudget = Math.floor(actualRemaining * 0.58);
  }

  const pdfPagesText = buildCompactPdfText(
    input.pdf.segments,
    extractFindingKeywords(input.diffFindings),
    pdfBudget,
  );

  if (maxPromptTokens !== undefined) {
    const totalCharBudget = maxPromptTokens * CHARS_PER_TOKEN_ESTIMATE;
    javaBudget = Math.max(
      0,
      totalCharBudget -
        systemPrompt.length -
        staticHeaderSections.length -
        diffSummary.length -
        pdfPagesText.length -
        140 -
        COMPACTION_SAFETY_MARGIN_CHARS,
    );
  }

  const javaContextText = formatJavaContextFiles(input.javaContextFiles, javaBudget);

  const userPrompt = [
    staticHeaderSections,
    `## Achados Determinísticos (XSD × AST)\n${diffSummary}`,
    `## Conteúdo da Nota Técnica\n${pdfPagesText}`,
    `## Contexto Java Allowlisted\n${javaContextText}`,
  ].join('\n\n');

  return { systemPrompt, userPrompt };
}

/** Builds structured system/user prompts for generating Java edits and synthetic JUnit/XML tests. */
export function buildPatchGenerationPrompt(
  input: LlmPatchRequest,
  maxPromptTokens?: number,
): {
  readonly systemPrompt: string;
  readonly userPrompt: string;
} {
  const systemPrompt = [
    'Você é um engenheiro Java 8 sênior mantendo parsers SEFAZ.',
    'Responda EXCLUSIVAMENTE com JSON válido: { "summary": string?, "edits": [{ "filePath", "searchBlock", "replaceBlock" }],',
    '"creates": [{ "filePath" (apenas src/test/java/*Test.java ou src/test/resources/synthetic/*.xml), "content" }] }.',
    'Use searchBlock exato existente no arquivo para edits; mantenha Java 8, dados sintéticos fictícios e preserve @JsonProperty existentes.',
  ].join(' ');

  const actionableItems = input.nc.items.filter((item) => item.decision !== 'SKIP');
  const itemsJson =
    maxPromptTokens !== undefined
      ? JSON.stringify(actionableItems)
      : JSON.stringify(actionableItems, null, 2);
  const headerSections = [
    `## NC Aprovada: ${input.nc.nc_id} (${input.nc.nt_ref.dfe} NT ${input.nc.nt_ref.nt_number} v${input.nc.nt_ref.nt_version})`,
    input.repo ? `## Repositório: ${input.repo.repoSlug} (base=${input.repo.basePackage})` : null,
    input.xsdSummary ? `## Resumo XSD Relevante\n${input.xsdSummary}` : null,
    `## Itens Acionáveis\n${itemsJson}`,
  ].filter((section): section is string => Boolean(section));

  const fixedChars =
    systemPrompt.length +
    headerSections.join('\n\n').length +
    '\n\n## Contexto Java Allowlisted\n'.length +
    (input.repairFeedback ? Math.min(input.repairFeedback.length, 6000) + 120 : 0);

  const javaBudget =
    maxPromptTokens !== undefined
      ? Math.max(
          0,
          maxPromptTokens * CHARS_PER_TOKEN_ESTIMATE - fixedChars - COMPACTION_SAFETY_MARGIN_CHARS,
        )
      : undefined;

  const sections = [
    ...headerSections,
    `## Contexto Java Allowlisted\n${formatJavaContextFiles(input.javaContextFiles, javaBudget)}`,
  ];

  return { systemPrompt, userPrompt: sections.join('\n\n') };
}

/** Extends the patch generation prompt with Maven/guardrail failure feedback for bounded repair. */
export function buildPatchRepairPrompt(
  input: LlmPatchRequest,
  maxPromptTokens?: number,
): {
  readonly systemPrompt: string;
  readonly userPrompt: string;
} {
  const base = buildPatchGenerationPrompt(input, maxPromptTokens);
  const rawFeedback =
    input.repairFeedback?.trim() || 'Erro de compilação ou teste sintético na tentativa anterior.';
  const feedback =
    maxPromptTokens !== undefined
      ? truncateAtLineBoundary(rawFeedback, 6000, '\n[... diagnóstico truncado ...]')
      : rawFeedback;
  return {
    systemPrompt: base.systemPrompt,
    userPrompt: `${base.userPrompt}\n\n## Diagnóstico da Falha Anterior (Corrija com Diff Mínimo)\n${feedback}`,
  };
}
