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

  it('cuts a long number in a test’s evidence instead of refusing the whole report', () => {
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
    const report = renderReport(input({ ciFailures: [failure] }));
    expect(report).toContain('120210…');
    expect(report).not.toContain('120210000000007');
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
