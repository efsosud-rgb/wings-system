// Fixtures shared by the report tests. They are made-up executions, PRs and reviews pinned to the
// fixed week, so every test sees the same numbers and a stale expectation fails loudly.
import type { Execution } from './execution-dir.js';
import { weekPeriod } from './period.js';
import type { MergedPr, ReportInput } from './report.js';
import type { ReviewResult } from './review.js';

export const WEEK = weekPeriod('2026-12-04');
export const at = (iso: string) => Date.parse(iso);

export function execution(overrides: Partial<Execution> & { id: string }): Execution {
  return {
    task: overrides.id.replace(/-\d{8}-\d{4}$/, ''),
    date: '2026-12-01',
    branch: null,
    path: `/x/${overrides.id}`,
    startedAt: WEEK.start,
    review: null,
    prNumber: null,
    stagingAt: null,
    ...overrides,
  };
}

const verdictLine: Record<ReviewResult['verdict'], string> = {
  aprovado: 'VEREDITO: APROVADO',
  aprovado_com_ressalvas: 'VEREDITO: APROVADO COM RESSALVAS',
  reprovado: 'VEREDITO: REPROVADO',
  desconhecido: 'sem a linha de veredito',
};

export const review = (verdict: ReviewResult['verdict'], reason = 'motivo', round = 1) => ({
  round,
  sha: 'sha',
  verdict,
  text: `${verdictLine[verdict]}\n\n## Ressalvas\n\n1. ${reason}.\n`,
  at: WEEK.start,
});

export function mergedPr(number: number, headBranch: string, createdAt: string): MergedPr {
  return {
    number,
    title: `PR ${number}`,
    headBranch,
    createdAt: at(createdAt),
    mergedAt: at(createdAt),
  };
}

export function input(overrides: Partial<ReportInput>): ReportInput {
  return {
    period: WEEK,
    executions: [],
    executionsInWeek: [],
    mergedPrs: [],
    ciRuns: [],
    ciFailures: [],
    ciSource: 'ok',
    incidents: [],
    lessons: [],
    warnings: [],
    sources: { executions: '/opt/agentes/execucoes', incidents: 'ok', ci: 'ok' },
    ...overrides,
  };
}
