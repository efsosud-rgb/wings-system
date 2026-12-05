// One agent execution folder (/opt/agentes/execucoes/<task>-<yyyyMMdd>-<hhmm>) as the Friday
// report sees it: when the task started, which PR it produced, how the independent review went
// and when the PR reached staging. Reads only files; the decision rules live in their own modules.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReviewResult } from './review.js';

/** Last execution folder of one task. A task can run more than once (a retake). */
export interface Execution {
  /** Folder name, e.g. "d-t116-20261203-0330". */
  id: string;
  /** meta.json `tarefa` when present: a folder with a date range names no task by itself. */
  task: string;
  /** The day the folder is named for (YYYY-MM-DD). */
  date: string;
  /** meta.json `branch`, when it recorded one. */
  branch: string | null;
  path: string;
  /** Task start, from meta.json `inicio` (fallback: the date and time in the folder name). */
  startedAt: number | null;
  /** Veredito of the review that was in force on the final commit (revisao-N, N largest). */
  review: {
    round: number;
    sha: string | null;
    verdict: string | null;
    text: string;
    at: number | null;
  } | null;
  prNumber: number | null;
  /** Instant the PR reached staging, from INTEGRACAO.md (null when it never did). */
  stagingAt: number | null;
}

export interface ExecutionSummary {
  id: string;
  task: string;
  startedAt: number | null;
  reviewVerdict: ReviewResult | null;
  /** Last write of the review file in force; an execution reviewed only in a later week is still reported there. */
  reviewedAt: number | null;
  prNumber: number | null;
  stagingAt: number | null;
}

const DIR_NAME = /^(?<task>.+)-(?<date>\d{8})-(?<time>\d{4})$/;

export function readExecutions(root: string): Execution[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    throw new Error(`pasta de execuções não encontrada: ${root}`);
  }
  const executions: Execution[] = [];
  for (const name of names.sort()) {
    const path = join(root, name);
    if (!isDirectory(path)) continue;
    const match = DIR_NAME.exec(name);
    if (!match?.groups) continue;
    const { date, time, task } = match.groups as { task: string; date: string; time: string };
    const meta = readMeta(join(path, 'meta.json'));
    executions.push({
      id: name,
      task: meta.task ?? task,
      date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
      branch: meta.branch,
      path,
      startedAt: startOf(meta.start, date, time),
      review: lastReview(path),
      prNumber: readPrNumber(join(path, 'PR.txt')),
      stagingAt: stagingInstant(join(path, 'INTEGRACAO.md'), date),
    });
  }
  return executions;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function readText(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

interface Meta {
  start: string | null;
  task: string | null;
  branch: string | null;
}

/** The fields of meta.json the report uses; a missing or broken file falls back to the folder. */
function readMeta(metaPath: string): Meta {
  const text = readText(metaPath);
  if (!text) return { start: null, task: null, branch: null };
  try {
    const parsed = JSON.parse(text) as { inicio?: unknown; tarefa?: unknown; branch?: unknown };
    return {
      start: parsed.inicio == null ? null : String(parsed.inicio),
      task: typeof parsed.tarefa === 'string' && parsed.tarefa ? parsed.tarefa : null,
      branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : null,
    };
  } catch {
    // A broken meta.json must not hide the execution: the folder name still says when it ran.
    return { start: null, task: null, branch: null };
  }
}

function startOf(start: string | null, date: string, time: string): number | null {
  if (start) {
    const parsed = Date.parse(start);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const stamp = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2)}:00-03:00`;
  const parsed = Date.parse(stamp);
  return Number.isNaN(parsed) ? null : parsed;
}

function readPrNumber(path: string): number | null {
  const digits = (readText(path) ?? '').replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

function lastReview(folder: string): Execution['review'] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return null;
  }
  const rounds = names
    .map((name) => /^revisao-(\d+)$/.exec(name))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b);
  for (const round of rounds.reverse()) {
    const dir = join(folder, `revisao-${round}`);
    const text = readText(join(dir, 'REVISAO.md'));
    if (!text) continue;
    // Only the verdict line is parsed here; verdictOf() in review.ts reads the words.
    let at: number | null = null;
    try {
      at = statSync(join(dir, 'REVISAO.md')).mtimeMs;
    } catch {
      // Unreadable timestamp: the review still counts, only its week may be unknown.
    }
    return {
      round,
      sha: (readText(join(dir, 'REVISADO_SHA.txt')) ?? '').trim() || null,
      verdict: text,
      text,
      at,
    };
  }
  return null;
}

// "Início: 2026-11-04T16:50:03+00:00" is compared to the Friday so an integration of an old
// execution never lands in this week's numbers.
function stagingInstant(path: string, folderDate: string): number | null {
  const text = readText(path);
  if (!text) return null;
  const result = /^RESULTADO:\s*(\S+)/m.exec(text);
  // The dispatcher writes INTEGRACAO.md only after a successful deploy to staging.
  if (!result || result[1] !== 'OK') return null;
  const start = /^- Início:\s*(\S+)/m.exec(text)?.[1];
  if (start) {
    const parsed = Date.parse(start);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const folderDay = Date.parse(
    `${folderDate.slice(0, 4)}-${folderDate.slice(4, 6)}-${folderDate.slice(6, 8)}T00:00:00Z`,
  );
  return Number.isNaN(folderDay) ? null : folderDay;
}
