import { describe, expect, it } from 'vitest';
import type { CiFailure } from './ci.js';
import type { Incident } from './incidents.js';
import {
  assertNoPersonalData,
  countBeforeProduction,
  countsOf,
  findPersonalData,
  productionIncidents,
  renderReport,
  reviewRows,
  weekRunsOf,
} from './report.js';
import { execution, input, mergedPr, review, WEEK } from './report-fixtures.js';

function rowsOf(overrides: Parameters<typeof input>[0]) {
  return reviewRows(input(overrides));
}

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
          // `gh` puts the run id in its own error: "Command failed: gh run view 47465403753 ...".
          'o log de uma rodada falha não foi baixado: Command failed: gh run view 47465403753 --log-failed',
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

  it('masks the values a failed assertion dumps in the evidence, and still writes the report', () => {
    // A log line can carry any value; the report never repeats it (see [omitido] in ci.ts).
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
    expect(report).toContain('[omitido]');
    expect(report).not.toContain('120210000000007');
    expect(report).not.toContain('120210000000005');
  });

  it('refuses a phone without formatting in an authored field, before any cut can hide it', () => {
    // The table cell used to cut 10+ digits to 6 and let the truncated phone leave as clean text.
    for (const title of ['lead 11987654321', 'lead 11 98765-4321']) {
      const pr = { ...mergedPr(1, 'agente/x-20261201-0000', '2026-12-02T00:00:00Z'), title };
      expect(() => renderReport(input({ mergedPrs: [pr] }))).toThrow(/dado pessoal/);
    }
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
