import { describe, expect, it } from 'vitest';
import {
  countApprovedFirstTime,
  renderReport,
  reviewRows,
  unreviewedExecutions,
} from './report.js';
import { reviewOf } from './review.js';
import { at, execution, input, review, WEEK } from './report-fixtures.js';

function rowsOf(overrides: Parameters<typeof input>[0]) {
  return reviewRows(input(overrides));
}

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
