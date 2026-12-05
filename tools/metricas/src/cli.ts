// Usage:
//   node tools/metricas/src/cli.ts --execucoes /opt/agentes/execucoes [--sexta AAAA-MM-DD]
//                                  [--repo <checkout do repositório>] [--saida <arquivo.md>]
// Writes the week's numbers as markdown to stdout (and to --saida). Read-only: it reads the
// execution folders, the local checkout (docs/incidentes.md) and the GitHub through `gh`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { classifyFailure, dedupeFailures } from './ci.js';
import { readExecutions, type Execution, type ExecutionSummary } from './execution-dir.js';
import { failureOf, collectGitHub } from './github.js';
import { INCIDENTS_PATH, parseIncidents, type Incident } from './incidents.js';
import { weeklyLessons, type Lesson } from './lessons.js';
import { isInPeriod, localDate, shiftDate, weekContaining, weekPeriod } from './period.js';
import { renderReport, weekRunsOf, type ReportInput } from './report.js';
import { reviewOf } from './review.js';

const DEFAULT_EXECUTIONS = '/opt/agentes/execucoes';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      execucoes: { type: 'string', default: DEFAULT_EXECUTIONS },
      sexta: { type: 'string' },
      repo: { type: 'string', default: process.cwd() },
      saida: { type: 'string' },
      'limite-gh': { type: 'string', default: '120' },
    },
  });
  const friday = values.sexta ? weekContaining(values.sexta) : weekContaining(localDate());
  const period = weekPeriod(friday);
  const executionsRoot = resolve(values.execucoes);
  const repo = resolve(values.repo);
  const timeoutSeconds = Number(values['limite-gh']);
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0)
    throw new Error('--limite-gh precisa ser um número de segundos');

  const executions = readExecutions(executionsRoot);
  const github = await collectGitHub(period.startDate, shiftDate(friday, 1), {
    cwd: repo,
    timeoutSeconds,
  });

  const inWeek = executions.filter((execution) => isInPeriod(execution.startedAt, period));
  const summaries: ExecutionSummary[] = executions.map((execution) => summaryOf(execution));

  const failures = dedupeFailures(
    github.failures
      // A failed run outside the window (the list is the last 500, not the week) is not this week.
      .filter((failure) => isInPeriod(failure.run.createdAt, period))
      .map((failure) => {
        const { kind, evidence } = classifyFailure(failure.log);
        return failureOf(failure, kind, evidence);
      }),
  );

  const incidentsPath = join(repo, INCIDENTS_PATH);
  let incidents: Incident[] = [];
  let incidentsSource = 'missing';
  if (existsSync(incidentsPath)) {
    try {
      incidents = parseIncidents(readFileSync(incidentsPath, 'utf8'));
      incidentsSource = 'ok';
    } catch (error) {
      incidentsSource = `erro ao ler ${INCIDENTS_PATH}: ${(error as Error).message}`;
    }
  }

  const lessons: Lesson[] = weeklyLessons(
    inWeek
      .map((execution) => {
        try {
          return {
            executionId: execution.id,
            markdown: readFileSync(join(execution.path, 'LICOES.md'), 'utf8'),
            date: execution.date,
          };
        } catch {
          return null;
        }
      })
      .filter(
        (item): item is { executionId: string; markdown: string; date: string } => item !== null,
      ),
    period,
  );

  const input: ReportInput = {
    period,
    executions,
    executionsInWeek: summaries,
    mergedPrs: github.mergedPrs,
    ciRuns: weekRunsOf(github.runs, period),
    ciFailures: failures,
    ciSource: github.ciSource,
    incidents,
    lessons,
    warnings: github.warnings,
    sources: { executions: executionsRoot, incidents: incidentsSource, ci: github.ciSource },
  };
  const report = renderReport(input);
  process.stdout.write(report);
  if (values.saida) writeFileSync(values.saida, report);
}

function summaryOf(execution: Execution): ExecutionSummary {
  return {
    id: execution.id,
    task: execution.task,
    startedAt: execution.startedAt,
    reviewVerdict: execution.review ? reviewOf(execution.review.text) : null,
    reviewedAt: execution.review?.at ?? null,
    prNumber: execution.prNumber,
    stagingAt: execution.stagingAt,
  };
}

main().catch((error: unknown) => {
  process.stderr.write(`met01: ${(error as Error).message}\n`);
  process.exitCode = 1;
});
