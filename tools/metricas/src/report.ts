// Builds the weekly markdown: the numbers go in tables, every gap is "—" with the reason, and no
// row is invented. The functions that produce the numbers are pure so the tests can pin them to a
// fixed week and fixed inputs.
import type { CiFailure, CiRun } from './ci.js';
import type { Execution, ExecutionSummary } from './execution-dir.js';
import type { Incident } from './incidents.js';
import type { Lesson } from './lessons.js';
import { formatDuration, isInPeriod, meanOf, medianOf, type Period } from './period.js';
import { reviewOf, type ReviewResult } from './review.js';

export interface MergedPr {
  number: number;
  title: string;
  headBranch: string;
  /** PR opened. */
  createdAt: number;
  mergedAt: number;
}

export interface PrCycle {
  number: number;
  title: string;
  taskStart: number | null;
  prOpened: number;
  mergedAt: number;
  stagedAt: number | null;
  /** From the task start to staging; null when either end is unknown. */
  toStaging: number | null;
  /** From the PR opening to staging; null when either end is unknown. */
  prToStaging: number | null;
  /** Why a duration is "—". */
  gap: string | null;
}

export interface ReviewRow {
  executionId: string;
  prNumber: number | null;
  round: number;
  sha: string | null;
  result: ReviewResult;
}

export interface ReportInput {
  period: Period;
  executions: Execution[];
  executionsInWeek: ExecutionSummary[];
  mergedPrs: MergedPr[];
  ciRuns: CiRun[];
  ciFailures: CiFailure[];
  /** "ok" when the GitHub runs were read; otherwise the reason, shown instead of a count. */
  ciSource: string;
  incidents: Incident[];
  lessons: Lesson[];
  warnings: string[];
  sources: { executions: string; incidents: string; ci: string };
}

export interface ReportCounts {
  merged: number;
  approvedFirstTime: number;
  rejected: number;
  ciRuns: number;
  ciFailingRuns: number;
  ciReal: number;
  ciFlaky: number;
  ciIndeterminate: number;
  errorsBeforeProduction: number;
  /** Null when the incident file has no entry (or could not be read) for the week. */
  productionErrors: number | null;
  lessons: number;
}

const SEPARATE = '—';

/** Task name of an agent branch: "agente/d-t116-20261203-0330" → "d-t116". */
export function taskOfBranch(branch: string): string | null {
  if (!branch.startsWith('agente/')) return null;
  const task = branch.slice('agente/'.length).replace(/-\d{8}-\d{4}$/, '');
  return task || null;
}

export function prCycles(input: ReportInput): PrCycle[] {
  return input.mergedPrs.map((pr) => {
    const task = taskOfBranch(pr.headBranch);
    const byPr = input.executions.find(
      (execution) => execution.prNumber === pr.number && execution.stagingAt != null,
    );
    const byTask = task
      ? lastOf(input.executions.filter((execution) => execution.task === task))
      : null;
    const taskStart = byTask?.startedAt ?? byPr?.startedAt ?? null;
    const stagedAt = byPr?.stagingAt ?? byTask?.stagingAt ?? null;
    const toStaging = taskStart != null && stagedAt != null ? stagedAt - taskStart : null;
    const prToStaging = stagedAt != null ? stagedAt - pr.createdAt : null;
    return {
      number: pr.number,
      title: pr.title,
      taskStart,
      prOpened: pr.createdAt,
      mergedAt: pr.mergedAt,
      stagedAt,
      toStaging,
      prToStaging,
      gap: gapReason(task, taskStart, stagedAt),
    };
  });
}

function lastOf(executions: Execution[]): Execution | null {
  return [...executions].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)).at(-1) ?? null;
}

function gapReason(
  task: string | null,
  taskStart: number | null,
  stagedAt: number | null,
): string | null {
  if (!task) return 'PR sem branch de agente';
  if (taskStart == null) return `sem execução registrada para a tarefa ${task}`;
  if (stagedAt == null)
    return `sem INTEGRACAO.md "RESULTADO: OK" para ${task} (staging não registrado)`;
  return null;
}

/** One row per execution that has a PR and a review: the review on its final commit decides. */
export function reviewRows(input: ReportInput): ReviewRow[] {
  return input.executions
    .filter(
      (execution) =>
        // An execution started in the week, or whose review was written in it (by the folder's
        // mtime), so a long task reviewed this week still counts.
        isInPeriod(execution.startedAt, input.period) ||
        outputOf(input, execution) != null ||
        isInPeriod(execution.review?.at, input.period),
    )
    .map((execution) => ({
      executionId: execution.id,
      prNumber: execution.prNumber,
      round: execution.review?.round ?? 0,
      sha: execution.review?.sha ?? null,
      // The review this week's report acts on: the newest one inside the window, else the last.
      result:
        outputOf(input, execution) ??
        reviewOf((reviewOfWeek(input, execution) ?? execution.review)?.text ?? ''),
    }))
    .sort((a, b) => a.executionId.localeCompare(b.executionId));
}

/** The newest review of this execution written inside the window (the folder keeps only the last). */
function reviewOfWeek(
  input: ReportInput,
  execution: Execution,
): NonNullable<Execution['review']> | null {
  return execution.review && isInPeriod(execution.review.at, input.period)
    ? execution.review
    : null;
}

/** The verdict a previous run left in the folder, when it was reviewed inside this window. */
function outputOf(input: ReportInput, execution: Execution): ReviewResult | null {
  const summary = input.executionsInWeek.find((candidate) => candidate.id === execution.id);
  const reviewedAt = summary?.reviewedAt;
  return reviewedAt != null && isInPeriod(reviewedAt, input.period)
    ? (summary?.reviewVerdict ?? null)
    : null;
}

/** A review passed on its first round, whether or not it carried ressalvas. */
export function isFirstRound(row: ReviewRow): boolean {
  return row.round === 1;
}

export function countApprovedFirstTime(rows: ReviewRow[]): number {
  return rows.filter(
    (row) =>
      isFirstRound(row) &&
      (row.result.verdict === 'aprovado' || row.result.verdict === 'aprovado_com_ressalvas'),
  ).length;
}

/** An execution whose final review is a rejection; the re-review of a corrected PR is its own row. */
export function countRejected(rows: ReviewRow[]): number {
  return rows.filter((row) => row.result.verdict === 'reprovado').length;
}

/** This tool reviewing its own change is a real gate, but not someone else's independent review. */
export function isSelfReview(row: ReviewRow): boolean {
  return row.executionId.startsWith(SELF_REVIEW_PREFIX);
}

const SELF_REVIEW_PREFIX = 'met01-';

export function countBeforeProduction(rows: ReviewRow[], failures: CiFailure[]): number {
  const rejected = countRejected(rows);
  const real = new Set(
    failures.filter((failure) => failure.kind === 'real').map((failure) => failure.runId),
  ).size;
  return rejected + real;
}

/** Incident dates are YYYY-MM-DD, left-closed and right-open like every other bound here. */
export function productionIncidents(incidents: Incident[], period: Period): Incident[] {
  return incidents.filter(
    (incident) => incident.date >= period.startDate && incident.date < period.endDate,
  );
}

export function countsOf(input: ReportInput): ReportCounts {
  const rows = reviewRows(input);
  return {
    merged: input.mergedPrs.length,
    approvedFirstTime: countApprovedFirstTime(rows),
    rejected: countRejected(rows),
    ciRuns: input.ciRuns.length,
    ciFailingRuns: input.ciFailures.length,
    ciReal: input.ciFailures.filter((failure) => failure.kind === 'real').length,
    ciFlaky: input.ciFailures.filter((failure) => failure.kind === 'flaky').length,
    ciIndeterminate: input.ciFailures.filter(
      (failure) => failure.kind === 'indeterminado' || failure.kind === 'sem_log',
    ).length,
    errorsBeforeProduction: countBeforeProduction(rows, input.ciFailures),
    productionErrors:
      input.sources.incidents === 'ok'
        ? productionIncidents(input.incidents, input.period).length
        : null,
    lessons: input.lessons.length,
  };
}

export function renderReport(input: ReportInput): string {
  const { period } = input;
  const counts = countsOf(input);
  const cycles = prCycles(input);
  const rows = reviewRows(input);
  const production =
    input.sources.incidents === 'ok' ? productionIncidents(input.incidents, period) : null;
  const lines: string[] = [];

  lines.push(`# Números da semana — ${period.label}`);
  lines.push('');
  lines.push(
    `Janela: ${period.startDate} 00:00 a ${period.endDate} 00:00 (horário de São Paulo). Só ids e contagens; nenhum dado pessoal.`,
  );
  lines.push('');
  lines.push('## Resumo');
  lines.push('');
  lines.push('| Item | Número |');
  lines.push('| ---- | -----: |');
  lines.push(`| PRs juntados na semana | ${counts.merged} |`);
  lines.push(
    `| Aprovados de primeira na revisão independente | ${counts.approvedFirstTime} de ${rows.length} revisões |`,
  );
  lines.push(`| Reprovados na revisão | ${counts.rejected} |`);
  lines.push(
    input.sources.ci === 'ok'
      ? `| Rodadas de CI | ${counts.ciRuns} (${counts.ciFailingRuns} falharam: ${counts.ciReal} erro real, ${counts.ciFlaky} teste instável, ${counts.ciIndeterminate} sem classificação) |`
      : `| Rodadas de CI | ${SEPARATE} (${input.sources.ci}) |`,
  );
  lines.push(`| Erros achados antes da produção | ${counts.errorsBeforeProduction} |`);
  lines.push(
    `| Erros que chegaram à produção | ${counts.productionErrors ?? `${SEPARATE} (${input.sources.incidents === 'missing' ? 'arquivo de incidentes ainda não existe' : 'arquivo de incidentes não pôde ser lido'})`} |`,
  );
  lines.push(`| Lições novas | ${counts.lessons} |`);
  lines.push('');

  lines.push('## PRs juntados e tempo até o staging');
  lines.push('');
  if (cycles.length === 0) {
    lines.push(`Nenhum PR juntado na semana.`);
  } else {
    lines.push(
      '| PR | Título | Início da tarefa → staging | Abertura do PR → staging | Sem dado |',
    );
    lines.push('| --: | ----- | ------------------------: | ----------------------: | -------- |');
    for (const cycle of cycles) {
      lines.push(
        `| #${cycle.number} | ${cell(cycle.title)} | ${durationCell(cycle.toStaging)} | ${durationCell(cycle.prToStaging)} | ${cycle.gap ?? SEPARATE} |`,
      );
    }
    const stages = cycles
      .map((cycle) => cycle.toStaging)
      .filter((value): value is number => value != null);
    lines.push('');
    lines.push(
      `Média início da tarefa → staging: ${averageCell(stages)}${stages.length > 0 ? ` (mediana ${formatDuration(medianOf(stages) ?? 0)}; ${stages.length} de ${cycles.length} PRs com staging registrado)` : ''}.`,
    );
  }
  lines.push('');

  lines.push('## Revisão independente');
  lines.push('');
  if (rows.length === 0) {
    lines.push('Nenhuma revisão registrada nas execuções da semana.');
  } else {
    lines.push('| Execução | PR | Rodada | Veredito | Motivo (uma linha) |');
    lines.push('| -------- | -: | -----: | -------- | ------------------ |');
    for (const row of rows) {
      lines.push(
        `| ${row.executionId} | ${row.prNumber != null ? `#${row.prNumber}` : SEPARATE} | ${row.round || SEPARATE} | ${labelOf(row.result.verdict)} | ${cell(row.result.reason)} |`,
      );
    }
    const self = rows.filter(isSelfReview);
    const own = rows.filter((row) => !isSelfReview(row));
    lines.push('');
    lines.push(
      `Aprovadas de primeira: ${countApprovedFirstTime(rows)} de ${rows.length}. Reprovadas: ${countRejected(rows)}. "Com ressalvas" conta como aprovada (o revisor não vê bloqueio).`,
    );
    if (self.length > 0) {
      const label =
        self.length === 1 ? 'execução da própria ferramenta' : 'execuções da própria ferramenta';
      lines.push(
        `Inclui ${self.length} ${label} (${self.map((row) => row.executionId).join(', ')}); sem elas, ${countApprovedFirstTime(own)} de ${own.length} aprovadas de primeira.`,
      );
    }
  }
  lines.push('');

  lines.push('## CI');
  lines.push('');
  // Without the run list there is no count: "0 rodadas" and "nenhuma falhou" would both be claims.
  const reads = input.sources.ci === 'ok';
  lines.push(
    reads
      ? `Rodadas na semana: ${counts.ciRuns}.`
      : `Rodadas na semana: ${SEPARATE} (${input.sources.ci}).`,
  );
  lines.push('');
  const failures = input.ciFailures;
  if (!reads) {
    lines.push(
      `Sem a lista de rodadas não dá para separar erro real de teste instável; nada foi conferido.`,
    );
  } else if (failures.length === 0) {
    lines.push('Nenhuma rodada falhou na semana.');
  } else {
    lines.push('| Resultado | Branch | Commit | Quando | Prova |');
    lines.push('| --------- | ------ | ------ | ------ | ----- |');
    for (const failure of failures) {
      lines.push(
        `| ${labelOfKind(failure.kind)} | ${cell(failure.branch)} | \`${failure.headSha.slice(0, 8)}\` | ${shortDate(failure.createdAt)} | ${cell(failure.evidence)} |`,
      );
    }
    lines.push('');
    lines.push(
      `Falhas reais: ${counts.ciReal}. Teste instável: ${counts.ciFlaky}. Sem classificação: ${counts.ciIndeterminate} (conferir o log do job).`,
    );
  }
  lines.push('');

  lines.push('## Erros antes e depois da produção');
  lines.push('');
  lines.push('| Onde | Erros |');
  lines.push('| ---- | ----: |');
  lines.push(`| Revisão independente (reprovados) | ${counts.rejected} |`);
  lines.push(`| CI (falhas reais) | ${counts.ciReal} |`);
  lines.push(
    `| Staging | ${SEPARATE} (não há fonte automática; conferir os RELATORIO.md das execuções) |`,
  );
  lines.push(`| Produção | ${production ? production.length : SEPARATE} |`);
  lines.push('');
  if (production && production.length > 0) {
    lines.push('| Data | Incidente | Origem | Detectado | Situação |');
    lines.push('| ---- | --------- | ------ | --------- | -------- |');
    for (const incident of production) {
      lines.push(
        `| ${incident.date} | ${cell(incident.title)} | ${cell(incident.origin)} | ${cell(incident.detectedIn)} | ${cell(incident.status)} |`,
      );
    }
    lines.push('');
  }
  lines.push(
    `Fonte de produção: \`${input.sources.incidents === 'ok' ? 'docs/incidentes.md' : input.sources.incidents}\`.`,
  );
  lines.push('');

  lines.push('## Lições novas');
  lines.push('');
  if (input.lessons.length === 0) {
    lines.push('Nenhuma lição datada dentro da semana.');
  } else {
    for (const lesson of input.lessons) {
      lines.push(`- ${cell(lesson.heading)} (${lesson.source})`);
    }
  }
  lines.push('');

  if (input.warnings.length > 0) {
    lines.push('## Avisos da coleta');
    lines.push('');
    for (const warning of input.warnings) lines.push(`- ${warning}`);
    lines.push('');
  }

  lines.push(
    `Fontes: GitHub (PRs e rodadas do CI do repositório); \`${input.sources.executions}\` (execuções: meta.json, revisao-*, INTEGRACAO.md, LICOES.md).`,
  );
  lines.push('');

  const markdown = lines.join('\n');
  assertNoPersonalData(markdown);
  return markdown;
}

function durationCell(ms: number | null): string {
  return ms == null ? SEPARATE : formatDuration(ms);
}

function averageCell(values: number[]): string {
  const mean = meanOf(values);
  return mean == null ? `${SEPARATE} (nenhum PR com staging registrado)` : formatDuration(mean);
}

function labelOf(verdict: ReviewResult['verdict']): string {
  switch (verdict) {
    case 'aprovado':
      return 'aprovado';
    case 'aprovado_com_ressalvas':
      return 'aprovado com ressalvas';
    case 'reprovado':
      return 'reprovado';
    default:
      return 'desconhecido';
  }
}

function labelOfKind(kind: CiFailure['kind']): string {
  switch (kind) {
    case 'real':
      return 'erro real';
    case 'flaky':
      return 'teste instável';
    case 'sem_log':
      return 'sem log';
    default:
      return 'indeterminado';
  }
}

function shortDate(instant: number): string {
  return new Date(instant).toISOString().slice(0, 16).replace('T', ' ');
}

/** Digits of 10 or more in free text (a test's evidence, a lesson) are cut: they read as an id. */
const LONG_DIGITS = /\d{10,}/g;
const BACKTICK = '`';

// Free text repeats the reviewer's code: backticked identifiers, quoted regexes and
// `file.ts:12` references. In full they buried the reason and looked like ids.
const CALL = /[A-Za-z_$][\w$]*\(\.{0,3}\)?/g;
const QUOTED = new RegExp(`${BACKTICK}[^${BACKTICK}]*${BACKTICK}`, 'g');
const REGEX = /\/\S*?\/[a-z]*/g;

/**
 * One line for a table cell: pipes escaped, code shortened, and any run of 10+ digits cut (a test's
 * value can be a person's number).
 */
function cell(text: string): string {
  const flat = text
    .replace(QUOTED, '…')
    .replace(REGEX, '…')
    .replace(/\|/g, '/')
    .replace(/\s+/g, ' ')
    .replace(CALL, '…')
    .replace(LONG_DIGITS, (run) => `${run.slice(0, 6)}…`)
    .trim();
  return flat || SEPARATE;
}

const PERSONAL_DATA: { name: string; pattern: RegExp }[] = [
  { name: 'e-mail', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: 'CPF', pattern: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{14}\b/ },
];

// Brazilian phones: 55 + DDD + 8/9 digits, or an 8/9-digit local number with the usual separators
// ("11 91234-5678", "(11) 3456-7890", "3456-7890").
const PHONE_WITH_SEPARATOR =
  /(?<![\w-])(?:\+?55\s*)?(?:\(\d{2}\)|\d{2})?\s?9?\d{4}[-\s.]\d{4}\b|(?<![\w-])(?:\+?55\D{0,3})(?:\(?\d{2}\)?[\s-]?)?9?\d{4}[\s-]?\d{4}\b/;
// A bare 10+ digit run is an id (it may be 11 or 14 digits: CPF length, with no formatting), so it
// is refused unless it is part of a timestamp ("2026-12-03T...") or this tool's own execution-id
// pattern ("d-t116-20261203-0330").
const RUN_OF_DIGITS = /\d{10,}/g;
const PHONE = /(?:\+?55\s*)?\(?\d{2}\)?\s?9?\d{4}[\s.-]\d{4}\b/g;
const ID_PREFIX = /[dt]-\w+-\d{8}-$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T/;

export interface PersonalDataCheck {
  /** "e-mail", "CPF", "telefone" or "número longo". */
  kind: string;
  match: string;
}

/** The findings of the last gate, empty when the text is clean. */
export function findPersonalData(text: string): PersonalDataCheck[] {
  const found: PersonalDataCheck[] = [];
  for (const { name, pattern } of PERSONAL_DATA) {
    const match = pattern.exec(text);
    if (match) found.push({ kind: name, match: match[0].slice(0, 20) });
  }
  const phone = PHONE_WITH_SEPARATOR.exec(text);
  if (phone) found.push({ kind: 'telefone', match: phone[0] });
  for (const match of text.matchAll(RUN_OF_DIGITS)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    const after = text.slice(match.index + match[0].length);
    if (
      INSTANT.test(`${match[0]}${after}`) ||
      ID_PREFIX.test(before) ||
      PHONE.test(text.slice(Math.max(0, match.index - 16), match.index + match[0].length + 8))
    )
      continue;
    found.push({ kind: 'número longo', match: match[0] });
    break;
  }
  return found;
}

/** A last gate: the report never leaves with an e-mail, a phone, a CPF or a bare long id. */
export function assertNoPersonalData(text: string): void {
  const [found] = findPersonalData(text);
  if (found)
    throw new Error(
      `o resumo teria dado pessoal (${found.kind}): "${found.match}…"; confira os títulos dos PRs`,
    );
}

export function weekRunsOf(runs: CiRun[], period: Period): CiRun[] {
  return runs.filter((run) => isInPeriod(run.createdAt, period));
}
