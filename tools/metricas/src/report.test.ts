import { describe, expect, it } from 'vitest';
import type { CiFailure } from './ci.js';
import type { Execution } from './execution-dir.js';
import type { Incident } from './incidents.js';
import { weekPeriod } from './period.js';
import {
  assertNoPersonalData,
  countApprovedFirstTime,
  countBeforeProduction,
  countsOf,
  findPersonalData,
  prCycles,
  productionIncidents,
  renderReport,
  reviewRows,
  taskOfBranch,
  unreviewedExecutions,
  weekRunsOf,
  type MergedPr,
  type ReportInput,
} from './report.js';
import { reviewOf, type ReviewResult } from './review.js';

const WEEK = weekPeriod('2026-12-04');
const at = (iso: string) => Date.parse(iso);

function execution(overrides: Partial<Execution> & { id: string }): Execution {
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

const review = (verdict: ReviewResult['verdict'], reason = 'motivo', round = 1) => ({
  round,
  sha: 'sha',
  verdict,
  text: `${verdictLine[verdict]}\n\n## Ressalvas\n\n1. ${reason}.\n`,
  at: WEEK.start,
});

function mergedPr(number: number, headBranch: string, createdAt: string): MergedPr {
  return {
    number,
    title: `PR ${number}`,
    headBranch,
    createdAt: at(createdAt),
    mergedAt: at(createdAt),
  };
}

function input(overrides: Partial<ReportInput>): ReportInput {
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

function rowsOf(overrides: Partial<ReportInput>) {
  return reviewRows(input(overrides));
}

describe('PRs merged in the week', () => {
  const pr = (number: number, mergedAt: string) =>
    ({
      number,
      title: `PR ${number}`,
      headBranch: `agente/d-t${number}-20261201-0000`,
      createdAt: at('2026-12-01T00:00:00Z'),
      mergedAt: at(mergedAt),
    }) satisfies MergedPr;

  it('counts by the merge instant, so a PR on either week edge is counted once', () => {
    const input1 = input({
      mergedPrs: [
        // Friday 27/11 22:00 São Paulo is Saturday 01:00 UTC: the previous week, not this one.
        pr(1, '2026-11-28T01:00:00Z'),
        // Friday 04/12 23:59 São Paulo: still this week.
        pr(2, '2026-12-05T02:59:00Z'),
        // Saturday 05/12 00:01 São Paulo: the next week.
        pr(3, '2026-12-05T03:01:00Z'),
      ],
    });
    expect(countsOf(input1).merged).toBe(1);
    expect(prCycles(input1).map((cycle) => cycle.number)).toEqual([2]);
  });

  it('counts the week’s first instant and leaves out the closing one', () => {
    const input1 = input({
      mergedPrs: [pr(4, '2026-11-28T03:00:00Z'), pr(5, '2026-12-05T03:00:00Z')],
    });
    expect(countsOf(input1).merged).toBe(1);
  });
});

describe('time from the task to staging', () => {
  it('measures from the task start to the staging instant of the same PR', () => {
    const base = execution({
      id: 'd-t100-20261202-0030',
      startedAt: at('2026-12-02T00:00:00Z'),
      prNumber: 95,
      stagingAt: at('2026-12-02T02:18:18Z'),
    });
    const [cycle] = prCycles(
      input({
        executions: [base],
        mergedPrs: [
          mergedPr(95, base.id.replace('d-t100', 'agente/d-t100'), '2026-12-02T00:57:03Z'),
        ],
      }),
    );
    expect(cycle?.taskStart).toBe(at('2026-12-02T00:00:00Z'));
    expect(cycle?.toStaging).toBe(2 * 3_600_000 + 18 * 60_000 + 18_000);
    expect(cycle?.prToStaging).toBe(1 * 3_600_000 + 21 * 60_000 + 15_000);
    expect(cycle?.gap).toBeNull();
  });

  it('uses the task’s last execution before staging when the folder has no INTEGRACAO.md', () => {
    const executions = [
      execution({
        id: 'd-t101-20261202-0000',
        startedAt: at('2026-12-02T00:00:00Z'),
        prNumber: 97,
      }),
      execution({
        id: 'd-t101-20261203-0000',
        startedAt: at('2026-12-03T00:00:00Z'),
        prNumber: 97,
        stagingAt: at('2026-12-03T04:00:00Z'),
      }),
    ];
    const [cycle] = prCycles(
      input({
        executions,
        mergedPrs: [mergedPr(97, 'agente/d-t101-20261203-0000', '2026-12-03T01:00:00Z')],
      }),
    );
    expect(cycle?.taskStart).toBe(at('2026-12-03T00:00:00Z'));
    expect(cycle?.toStaging).toBe(4 * 3_600_000);
  });

  it('writes "—" with the reason when staging was never recorded, and never 0', () => {
    const base = execution({
      id: 'd-t102-20261202-0030',
      startedAt: at('2026-12-02T00:00:00Z'),
      prNumber: 93,
    });
    const [cycle] = prCycles(
      input({
        executions: [base],
        mergedPrs: [mergedPr(93, 'agente/d-t102-20261202-0030', '2026-12-02T00:50:00Z')],
      }),
    );
    expect(cycle?.toStaging).toBeNull();
    expect(cycle?.gap).toMatch(/sem INTEGRACAO\.md/);
    const report = renderReport(
      input({
        executions: [base],
        mergedPrs: [mergedPr(93, 'agente/d-t102-20261202-0030', '2026-12-02T00:50:00Z')],
      }),
    );
    expect(report).toContain('| #93 | PR 93 | — | — | sem INTEGRACAO.md');
  });

  it('says why a row has no duration when the branch is not an agent branch', () => {
    const [cycle] = prCycles(
      input({ mergedPrs: [mergedPr(50, 'hotfix/manual', '2026-12-02T00:00:00Z')] }),
    );
    expect(cycle?.gap).toBe('PR sem branch de agente');
  });

  it('turns a branch into its task name', () => {
    expect(taskOfBranch('agente/d-t116-20261203-0330')).toBe('d-t116');
    expect(taskOfBranch('develop')).toBeNull();
    expect(taskOfBranch('agente/')).toBeNull();
  });

  it('never prints a negative duration when the retake started after the staging', () => {
    const executions = [
      execution({
        id: 'd-t100-20261202-0000',
        startedAt: at('2026-12-02T00:00:00Z'),
        prNumber: 96,
      }),
      // The retake after the deploy: its start is later than the staging instant.
      execution({
        id: 'd-t100-20261202-0040',
        startedAt: at('2026-12-04T00:00:00Z'),
        prNumber: 96,
        stagingAt: at('2026-12-02T02:00:00Z'),
      }),
    ];
    const [cycle] = prCycles(
      input({
        executions,
        mergedPrs: [mergedPr(96, 'agente/d-t100-20261202-0000', '2026-12-02T01:00:00Z')],
      }),
    );
    expect(cycle?.toStaging).toBe(2 * 3_600_000);
    expect(cycle?.toStaging).not.toBeLessThan(0);
    const report = renderReport(
      input({
        executions,
        mergedPrs: [mergedPr(96, 'agente/d-t100-20261202-0000', '2026-12-02T01:00:00Z')],
      }),
    );
    expect(report).not.toMatch(/-\d+ h/);
  });

  it('finds the execution of a branch whose folder names a date range', () => {
    const base = execution({
      id: 'arq-20261130-20261201-0000',
      task: 'arq-20261130',
      branch: 'agente/arq-20261130-20261201-0000',
      startedAt: at('2026-12-01T00:00:00Z'),
      prNumber: 120,
      stagingAt: at('2026-12-01T03:00:00Z'),
    });
    const [cycle] = prCycles(
      input({
        executions: [base],
        mergedPrs: [mergedPr(120, 'agente/arq-20261130-20261201-0000', '2026-12-01T01:00:00Z')],
      }),
    );
    expect(cycle?.taskStart).toBe(at('2026-12-01T00:00:00Z'));
    expect(cycle?.toStaging).toBe(3 * 3_600_000);
    expect(cycle?.gap).toBeNull();
  });
});

describe('independent review', () => {
  const rows = rowsOf({
    executions: [
      execution({ id: 'd-t1-20261201-0000', prNumber: 1, review: review('aprovado') }),
      execution({
        id: 'd-t2-20261201-0000',
        prNumber: 2,
        review: review('aprovado_com_ressalvas'),
      }),
      execution({ id: 'd-t3-20261201-0000', prNumber: 3, review: review('reprovado') }),
      // Rejected in round 1, approved in round 2: the final review is the one that counts.
      execution({
        id: 'd-t4-20261201-0000',
        prNumber: 4,
        review: review('aprovado_com_ressalvas', 'motivo', 2),
      }),
      execution({ id: 'd-t5-20261201-0000', prNumber: null, review: review('reprovado') }),
    ],
  });

  it('counts only the PRs approved on the first round as approved first time', () => {
    expect(rows).toHaveLength(5);
    expect(countApprovedFirstTime(rows)).toBe(2);
  });

  it('counts every final rejection, including one without a PR', () => {
    expect(rows.filter((row) => row.result.verdict === 'reprovado')).toHaveLength(2);
  });

  it('takes the verdict recorded for this week over the older one left in the folder', () => {
    // Started and reviewed inside the week, but the folder only still has an older review.
    const reviewedInWeek = WEEK.start + 2 * 86_400_000;
    const old = execution({
      id: 'd-t6-20261120-0000',
      startedAt: at('2026-11-20T00:00:00Z'),
      prNumber: 6,
      review: review('reprovado'),
    });
    const summaries = [
      {
        id: old.id,
        task: 'd-t6',
        startedAt: old.startedAt,
        reviewVerdict: reviewOf(review('aprovado_com_ressalvas').text),
        reviewedAt: reviewedInWeek,
        prNumber: 6,
        stagingAt: null,
      },
    ];
    const rows = reviewRows(
      input({ period: WEEK, executions: [old], executionsInWeek: summaries }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.result.verdict).toBe('aprovado_com_ressalvas');
  });

  it('counts a task that started before the week but was reviewed inside it', () => {
    const old = execution({
      id: 'd-t8-20261101-0000',
      startedAt: at('2026-11-01T00:00:00Z'),
      prNumber: 8,
      review: { ...review('aprovado'), at: at('2026-12-02T10:00:00Z') },
    });
    expect(rowsOf({ executions: [old] })).toHaveLength(1);
  });

  it('leaves out a task that started before the week and was reviewed before it', () => {
    const old = execution({
      id: 'd-t9-20261101-0000',
      startedAt: at('2026-11-01T00:00:00Z'),
      prNumber: 9,
      review: { ...review('aprovado'), at: at('2026-11-02T10:00:00Z') },
    });
    expect(rowsOf({ executions: [old] })).toHaveLength(0);
  });

  it('shows "desconhecido" instead of a guess when the file has no verdict line', () => {
    const rows = rowsOf({
      executions: [
        execution({ id: 'd-t7-20261201-0000', prNumber: 7, review: review('desconhecido') }),
      ],
    });
    expect(rows[0]?.result.verdict).toBe('desconhecido');
  });

  it('leaves an execution with no review file out of the denominator', () => {
    const rows = rowsOf({
      executions: [
        execution({ id: 'd-t1-20261201-0000', prNumber: 1, review: review('aprovado') }),
        execution({ id: 'd-t2-20261201-0000', prNumber: null }),
        execution({ id: 'd-t3-20261201-0000', prNumber: 3 }),
      ],
    });
    expect(rows).toHaveLength(1);
    const report = renderReport(
      input({
        executions: [
          execution({ id: 'd-t1-20261201-0000', prNumber: 1, review: review('aprovado') }),
          execution({ id: 'd-t2-20261201-0000', prNumber: null }),
          execution({ id: 'd-t3-20261201-0000', prNumber: 3 }),
        ],
      }),
    );
    expect(report).toContain('| Aprovados de primeira na revisão independente | 1 de 1 revisões |');
    expect(report).toContain('Aprovadas de primeira: 1 de 1.');
    // The unreviewed executions are named apart with the reason, never as "revisões".
    expect(report).toContain(
      'Sem revisão registrada na semana (fora do denominador): d-t2-20261201-0000, d-t3-20261201-0000.',
    );
    expect(
      unreviewedExecutions(
        input({
          executions: [
            execution({ id: 'd-t1-20261201-0000', prNumber: 1, review: review('aprovado') }),
            execution({ id: 'd-t2-20261201-0000' }),
          ],
        }),
      ).map((item) => item.id),
    ).toEqual(['d-t2-20261201-0000']);
  });

  it('says "—" instead of "0 de 0" when the week has no review at all', () => {
    const report = renderReport(input({ executions: [execution({ id: 'd-t2-20261201-0000' })] }));
    expect(report).toContain('| Aprovados de primeira na revisão independente | — |');
  });
});

describe('errors before and after production', () => {
  const failure = (runId: number, kind: CiFailure['kind']): CiFailure => ({
    runId,
    branch: 'agente/x',
    headSha: 'abcdef1234567890',
    createdAt: WEEK.start,
    steps: [],
    kind,
    evidence: 'e',
  });

  it('adds rejections to the runs with a real CI error, counting each run once', () => {
    const rows = rowsOf({
      executions: [
        execution({ id: 'd-t1-20261201-0000', prNumber: 1, review: review('reprovado') }),
        execution({ id: 'd-t2-20261201-0000', prNumber: 2, review: review('aprovado') }),
      ],
    });
    expect(
      countBeforeProduction(rows, [failure(1, 'real'), failure(1, 'real'), failure(2, 'flaky')]),
    ).toBe(2);
  });

  it('counts production incidents inside the week only', () => {
    const incidents: Incident[] = [
      { date: '2026-11-27', title: 'antigo', origin: '—', detectedIn: '—', pr: '—', status: '—' },
      {
        date: '2026-11-28',
        title: 'primeiro dia',
        origin: '—',
        detectedIn: '—',
        pr: '—',
        status: '—',
      },
      {
        date: '2026-12-04',
        title: 'último dia',
        origin: '—',
        detectedIn: '—',
        pr: '—',
        status: '—',
      },
      {
        date: '2026-12-05',
        title: 'da semana seguinte',
        origin: '—',
        detectedIn: '—',
        pr: '—',
        status: '—',
      },
    ];
    expect(productionIncidents(incidents, WEEK).map((incident) => incident.title)).toEqual([
      'primeiro dia',
      'último dia',
    ]);
  });

  it('shows "—" and the reason when there is no incident file', () => {
    const report = renderReport(
      input({ sources: { executions: 'x', incidents: 'missing', ci: 'ok' } }),
    );
    expect(report).toContain(
      '| Erros que chegaram à produção | — (arquivo de incidentes ainda não existe) |',
    );
    expect(
      countsOf(input({ sources: { executions: 'x', incidents: 'missing', ci: 'ok' } }))
        .productionErrors,
    ).toBeNull();
  });

  it('shows the reason instead of a zero when the CI runs could not be read', () => {
    const report = renderReport(
      input({ sources: { executions: 'x', incidents: 'ok', ci: 'HTTP 403: rate limit' } }),
    );
    expect(report).toContain('| Rodadas de CI | — (HTTP 403: rate limit) |');
    expect(report).toContain('Rodadas na semana: — (HTTP 403: rate limit).');
    expect(report).not.toContain('Nenhuma rodada falhou na semana.');
    // The CI failures are unknown, so the total of errors and the CI row say "—", never 0.
    expect(report).not.toContain('| Erros achados antes da produção | 0 |');
    expect(report).toContain('| CI (falhas reais) | — (HTTP 403: rate limit) |');
  });

  it('survives the degraded mode: a real 11-digit run id in a warning must not trip the gate', () => {
    // A real CI run id of this repository has 11 digits; the gate used to refuse it and kill the
    // report in the exact scenario the "—" line exists for (GitHub rate limit on log download).
    const report = renderReport(
      input({
        ciSource: 'ok',
        warnings: [
          'o log de uma rodada falha não foi baixado: HTTP 403: API rate limit exceeded',
          'nao consegui ler as rodadas do CI (gh run list): HTTP 403: API rate limit exceeded',
        ],
        ciFailures: [
          {
            runId: 47465403753,
            branch: 'agente/met01-20261205-0000',
            headSha: '81b25ae3d122046ec589f26b6b32e6e1addd04b2',
            createdAt: WEEK.start,
            steps: [],
            kind: 'sem_log',
            evidence: 'log do job indisponível (expirado ou sem permissão)',
          },
        ],
      }),
    );
    expect(report).toContain('## Avisos da coleta');
    expect(report).toContain('| sem log |');
    expect(report).not.toContain('47465403753');
  });

  it('keeps only the runs of the week', () => {
    const run = (createdAt: number) => ({
      id: createdAt,
      branch: 'b',
      headSha: 's',
      conclusion: 'success',
      createdAt,
    });
    expect(weekRunsOf([run(WEEK.start - 1), run(WEEK.start), run(WEEK.end)], WEEK)).toHaveLength(1);
    // A failed run from three weeks earlier is in the last 500 but not in the week's count.
    expect(weekRunsOf([run(WEEK.start - 21 * 86_400_000)], WEEK)).toHaveLength(0);
  });
});

describe('the markdown', () => {
  it('never leaves with an e-mail, a phone, a CPF or a bare long id', () => {
    expect(findPersonalData('ok 2026-12-04T01:00:00Z d-t116-20261203-0330 #99')).toEqual([]);
    expect(findPersonalData('fale com alguem@exemplo.com.br')[0]?.kind).toBe('e-mail');
    expect(findPersonalData('telefone 11 91234-5678')[0]?.kind).toBe('telefone');
    expect(findPersonalData('tel (11) 3456-7890')[0]?.kind).toBe('telefone');
    expect(findPersonalData('cpf 123.456.789-01')[0]?.kind).toBe('CPF');
    expect(findPersonalData('id 12345678901')[0]?.kind).toBe('número longo');
    // A Windows timestamp glued to the folder's HHMM clock is not a person's id.
    expect(findPersonalData('2026-12-03T03:20:00Z d-t113-20261203-0320111')).toEqual([]);
    expect(findPersonalData('cpf 12345678901')[0]?.kind).toBe('número longo');
  });

  it('stops the report when a PR title carries personal data', () => {
    const pr = {
      ...mergedPr(1, 'agente/x-20261201-0000', '2026-12-02T00:00:00Z'),
      title: 'lead joao@exemplo.com',
    };
    expect(() => renderReport(input({ mergedPrs: [pr] }))).toThrow(/dado pessoal \(e-mail\)/);
    expect(() => assertNoPersonalData('contato 11987654321')).toThrow(/dado pessoal/);
  });

  it('shortens code in a review reason instead of cutting it into a fake number', () => {
    const blocker =
      '**Dado pessoal sai no erro.** Em `apps/api/src/crm.ts:12` esperava ' +
      '/@\\+?\\d{10,}/ e a consulta atualiza a linha (set state = pending).';
    const row = execution({
      id: 'd-t9-20261201-0000',
      prNumber: 9,
      review: {
        ...review('reprovado'),
        text: 'VEREDITO: REPROVADO\n\n## Bloqueios\n\n1. ' + blocker + '\n',
      },
    });
    const report = renderReport(input({ executions: [row] }));
    expect(report).toContain(
      '| reprovado | **Dado pessoal sai no erro.** Em … esperava … e a consulta atualiza a linha',
    );
    expect(report).not.toContain('crm.ts:12');
  });

  it('refuses the report when a test’s evidence carries a bare long number', () => {
    const failure: CiFailure = {
      runId: 1,
      branch: 'agente/d-t1-20261201-0000',
      headSha: 'abcdef1234567890',
      createdAt: WEEK.start,
      steps: [],
      kind: 'real',
      evidence:
        "asserção falhou: expected [ '120210000000007' ] to deeply equal [ '120210000000005' ]",
    };
    expect(() => renderReport(input({ ciFailures: [failure] }))).toThrow(
      /dado pessoal \(número longo\)/,
    );
  });

  it('refuses a phone without formatting, before any cut can hide it', () => {
    // The table cell used to cut 10+ digits to 6 and let the truncated phone leave as clean text.
    for (const title of ['lead 11987654321', 'lead 11 98765-4321']) {
      const pr = { ...mergedPr(1, 'agente/x-20261201-0000', '2026-12-02T00:00:00Z'), title };
      expect(() => renderReport(input({ mergedPrs: [pr] }))).toThrow(/dado pessoal/);
    }
    const failure = {
      runId: 1,
      branch: 'agente/d-t1-20261201-0000',
      headSha: 'abcdef1234567890',
      createdAt: WEEK.start,
      steps: [],
      kind: 'real' as const,
      evidence: 'telefone do cliente: 11987654321',
    };
    expect(() => renderReport(input({ ciFailures: [failure] }))).toThrow(/dado pessoal/);
  });

  it('never repeats the personal data in the refusal message', () => {
    const pr = {
      ...mergedPr(1, 'agente/x-20261201-0000', '2026-12-02T00:00:00Z'),
      title: 'lead lead@exemplo.com',
    };
    try {
      renderReport(input({ mergedPrs: [pr] }));
      expect.unreachable('the report should have been refused');
    } catch (error) {
      expect((error as Error).message).toContain('e-mail');
      expect((error as Error).message).not.toContain('lead@exemplo.com');
    }
  });

  it('has every promised section and no pipe inside a title', () => {
    const pr = {
      ...mergedPr(1, 'agente/d-t1-20261201-0000', '2026-12-02T00:00:00Z'),
      title: 'a | b',
    };
    const report = renderReport(
      input({
        mergedPrs: [pr],
        lessons: [{ heading: 'lição', source: 'd-t1-20261201-0000' }],
      }),
    );
    for (const heading of [
      '# Números da semana — 28/11 a 04/12',
      '## Resumo',
      '## PRs juntados e tempo até o staging',
      '## Revisão independente',
      '## CI',
      '## Erros antes e depois da produção',
      '## Lições novas',
    ]) {
      expect(report).toContain(heading);
    }
    expect(report).toContain('| #1 | a / b |');
    expect(report).toContain('- lição (d-t1-20261201-0000)');
    expect(report).toContain('| Lições novas | 1 |');
  });

  it('says plainly when nothing merged and nothing failed', () => {
    const report = renderReport(input({}));
    expect(report).toContain('Nenhum PR juntado na semana.');
    expect(report).toContain('Nenhuma rodada falhou na semana.');
    expect(report).toContain('Nenhuma lição datada dentro da semana.');
    expect(report).toContain('| Erros que chegaram à produção | 0 |');
  });
});
