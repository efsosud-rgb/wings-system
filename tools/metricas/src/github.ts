// Read-only GitHub access through the `gh` CLI: merged PRs, every CI run of the week and the
// failed log of the runs that failed. Nothing here writes to GitHub.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { failedStepNames, maskValues, type CiFailure, type CiRun } from './ci.js';
import type { MergedPr } from './report.js';

const run = promisify(execFile);

interface GhOptions {
  cwd: string;
  /** Total seconds before a gh call is abandoned; the run goes to "avisos" instead of hanging. */
  timeoutSeconds: number;
}

export interface GitHubData {
  /** "ok", or why the runs could not be read; the report shows the reason instead of a zero. */
  ciSource: string;
  mergedPrs: MergedPr[];
  runs: CiRun[];
  /** Failed runs with their log; `log: null` when it could not be downloaded. */
  failures: { run: CiRun; steps: string[]; log: string | null }[];
  warnings: string[];
}

async function gh(args: string[], options: GhOptions): Promise<string> {
  const { stdout } = await run('gh', args, {
    cwd: options.cwd,
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeoutSeconds * 1000,
  });
  return stdout;
}

interface PullJson {
  number: number;
  title: string;
  headRefName: string;
  createdAt: string;
  mergedAt: string | null;
}

interface RunJson {
  databaseId: number;
  headBranch: string;
  headSha: string;
  conclusion: string | null;
  createdAt: string;
}

export async function collectGitHub(
  since: string,
  until: string,
  options: GhOptions,
): Promise<GitHubData> {
  const warnings: string[] = [];
  let mergedPrs: MergedPr[];
  let runs: CiRun[];
  try {
    const pullJson = JSON.parse(
      await gh(
        [
          'pr',
          'list',
          '--state',
          'merged',
          '--search',
          `merged:${since}..${until}`,
          '--limit',
          '200',
          '--json',
          'number,title,headRefName,createdAt,mergedAt',
        ],
        options,
      ),
    ) as PullJson[];
    mergedPrs = pullJson
      .filter((pull) => pull.mergedAt != null)
      .map((pull) => ({
        number: pull.number,
        title: pull.title,
        headBranch: pull.headRefName,
        createdAt: Date.parse(pull.createdAt),
        mergedAt: Date.parse(pull.mergedAt ?? ''),
      }))
      .filter((pull) => Number.isFinite(pull.mergedAt));
  } catch (error) {
    throw new Error(
      `não consegui ler os PRs do GitHub (gh pr list): ${maskValues(messageOf(error))}`,
      {
        cause: error,
      },
    );
  }
  try {
    const runsJson = JSON.parse(
      await gh(
        [
          'run',
          'list',
          '--limit',
          '500',
          '--json',
          'databaseId,headBranch,headSha,conclusion,createdAt',
        ],
        options,
      ),
    ) as RunJson[];
    runs = runsJson.map((item) => ({
      id: item.databaseId,
      branch: item.headBranch,
      headSha: item.headSha,
      conclusion: item.conclusion,
      createdAt: Date.parse(item.createdAt),
    }));
  } catch (error) {
    // The reason can carry a run id (gh puts it in its own error); mask it so the degraded mode,
    // which exists to survive this failure, still produces a report.
    const reason = `não consegui ler as rodadas do CI (gh run list): ${maskValues(messageOf(error))}`;
    warnings.push(reason);
    return { ciSource: reason, mergedPrs, runs: [], failures: [], warnings };
  }

  const failed = runs.filter((ciRun) => ciRun.conclusion === 'failure');
  const failures = await Promise.all(
    failed.map(async (ciRun) => {
      try {
        const log = await gh(['run', 'view', String(ciRun.id), '--log-failed'], options);
        return { run: ciRun, steps: failedStepNames(log), log };
      } catch (error) {
        warnings.push(`o log de uma rodada falha não foi baixado: ${maskValues(messageOf(error))}`);
        return { run: ciRun, steps: [], log: null };
      }
    }),
  );
  return { ciSource: 'ok', mergedPrs, runs, failures, warnings };
}

export function failureOf(
  failure: GitHubData['failures'][number],
  kind: CiFailure['kind'],
  evidence: string,
): CiFailure {
  return {
    runId: failure.run.id,
    branch: failure.run.branch,
    headSha: failure.run.headSha,
    createdAt: failure.run.createdAt,
    steps: failure.steps,
    kind,
    evidence,
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message.split('\n')[0] ?? error.name;
  return String(error);
}
