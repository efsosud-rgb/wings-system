import { describe, expect, it } from 'vitest';
import { prCycles, renderReport, taskOfBranch } from './report.js';
import { at, execution, input, mergedPr } from './report-fixtures.js';

describe('PRs merged in the week', () => {
  const pr = (number: number, mergedAt: string) => ({
    number,
    title: `PR ${number}`,
    headBranch: `agente/d-t${number}-20261201-0000`,
    createdAt: at('2026-12-01T00:00:00Z'),
    mergedAt: at(mergedAt),
  });

  it('counts a merge on either week edge once, by the merge instant', () => {
    const sample = input({
      mergedPrs: [
        // Friday 27/11 22:00 São Paulo is Saturday 01:00 UTC: the previous week, not this one.
        pr(1, '2026-11-28T01:00:00Z'),
        // Friday 04/12 23:59 São Paulo: still this week.
        pr(2, '2026-12-05T02:59:00Z'),
        // Saturday 05/12 00:01 São Paulo: the next week.
        pr(3, '2026-12-05T03:01:00Z'),
      ],
    });
    expect(prCycles(sample).map((cycle) => cycle.number)).toEqual([2]);
    expect(
      prCycles(
        input({ mergedPrs: [pr(4, '2026-11-28T03:00:00Z'), pr(5, '2026-12-05T03:00:00Z')] }),
      ).map((cycle) => cycle.number),
    ).toEqual([4]);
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

  it('does not take a retake of the same task from another branch as this PR’s task', () => {
    // The task ran again on a different branch later; only the branch's own executions count.
    const executions = [
      execution({
        id: 'd-t102-20261202-0030',
        branch: 'agente/d-t102-20261202-0030',
        startedAt: at('2026-12-02T00:30:00Z'),
        prNumber: 95,
        stagingAt: at('2026-12-02T02:10:00Z'),
      }),
      execution({
        id: 'd-t102-20261204-0000',
        branch: 'agente/d-t102-20261204-0000',
        startedAt: at('2026-12-04T00:00:00Z'),
      }),
    ];
    const [cycle] = prCycles(
      input({
        executions,
        mergedPrs: [mergedPr(95, 'agente/d-t102-20261202-0030', '2026-12-02T02:00:00Z')],
      }),
    );
    expect(cycle?.taskStart).toBe(at('2026-12-02T00:30:00Z'));
    expect(cycle?.toStaging).toBe(100 * 60_000);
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
