// CI failures, split into "real error" and "flaky test". The split is a keyword rule over the
// failed log of each run, and every failure keeps its evidence line so Eric can check the call.
// Anything the rule does not recognise is "indeterminado" — never guessed into either pile.
export type FailureKind = 'real' | 'flaky' | 'indeterminado' | 'sem_log';

export interface CiRun {
  id: number;
  branch: string;
  headSha: string;
  conclusion: string | null;
  createdAt: number;
}

export interface CiFailure {
  runId: number;
  branch: string;
  headSha: string;
  createdAt: number;
  /** Unique failed step names, in CI order. */
  steps: string[];
  kind: FailureKind;
  evidence: string;
}

interface Rule {
  kind: FailureKind;
  pattern: RegExp;
  reason: string;
}

// Ordered: the first rule that matches decides. A strong real error (a failing assertion, a type
// error) wins over a flaky-looking line, because a timeout can hide an assertion that really
// failed. The wrapper every failed step prints ("Command failed with exit code") is the weakest
// signal, so it comes after the flaky rules: a run that only timed out stays "teste instável".
export const RULES: Rule[] = [
  { kind: 'real', pattern: /AssertionError|expect\(received\)/i, reason: 'asserção falhou' },
  { kind: 'real', pattern: /error TS\d+:|\bTS\d{4}:/, reason: 'erro de tipo (typecheck)' },
  { kind: 'real', pattern: /\berror\s{2,}[A-Za-z@]/i, reason: 'erro no lint' },
  {
    kind: 'real',
    pattern: /\b(?:FAIL|✗|×)\s+.{0,200}\.test\.(?:ts|tsx|mjs)/i,
    reason: 'arquivo de teste falhou',
  },
  {
    kind: 'real',
    pattern: /Arquivo novo com \d+ linhas/i,
    reason: 'arquivo novo acima de 600 linhas',
  },
  {
    kind: 'flaky',
    pattern: /out of shared memory|max_locks_per_transaction/i,
    reason: 'Postgres sem espaço de trava para migrações em paralelo',
  },
  {
    kind: 'flaky',
    pattern: /EADDRINUSE/i,
    reason: 'porta ocupada no executor (outra execução no mesmo servidor)',
  },
  {
    kind: 'flaky',
    pattern: /Unhandled Errors/i,
    reason: 'erro não tratado depois do teste (jsdom desmontado)',
  },
  {
    kind: 'flaky',
    pattern: /timed out|Timeout of \d+ ?ms exceeded|Test timed out/i,
    reason: 'tempo esgotado sob carga do executor',
  },
  {
    kind: 'flaky',
    // A test named "a timeout and a rate limit answer 502" must not count: only the error sentence does.
    pattern: /rate limit exceeded|secondary rate limit|API rate limit/i,
    reason: 'limite de uso da API do GitHub no clone/instalação',
  },
  {
    kind: 'flaky',
    pattern: /ENOTFOUND|ECONNRESET|ETIMEDOUT|socket hang up/i,
    reason: 'rede do executor caiu',
  },
  {
    kind: 'real',
    pattern: /Command failed with exit code/i,
    reason: 'comando do portão saiu com erro',
  },
];

export function classifyFailure(log: string | null): { kind: FailureKind; evidence: string } {
  if (log === null) {
    return { kind: 'sem_log', evidence: 'log do job indisponível (expirado ou sem permissão)' };
  }
  for (const rule of RULES) {
    const line = evidenceLine(log, rule.pattern);
    if (line !== null) return { kind: rule.kind, evidence: `${rule.reason}: ${line}` };
  }
  return {
    kind: 'indeterminado',
    evidence: 'falha não reconhecida pelas regras; conferir o log do job',
  };
}

// Built from a string so the linter does not read the ESC (27) as a control character.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
// A failed assertion dumps whatever values it compared, and a log line can carry any of them.
// The report repeats none: a 10+ digit run becomes "[omitido]" (removal, not the 6-digit cut the
// review refused), while the final gate still refuses a long run that reaches it from an authored
// field (a PR title, a review reason, a lesson).
const VALUES = /\d{10,}/g;

/** Removal, not a cut: a value dumped by a failing test is never repeated in the report. */
export function maskValues(text: string): string {
  return text.replace(VALUES, '[omitido]');
}

function evidenceLine(log: string, pattern: RegExp): string | null {
  for (const raw of log.split(/\r?\n/)) {
    // `gh run view --log-failed` lines are "step<TAB>job<TAB>2026-…Z message"; keep the message.
    const parts = raw.split('\t');
    const message = (parts.at(-1) ?? raw)
      .replace(/^\S*Z\s/, '')
      .replace(ANSI, '')
      .trim();
    if (message && pattern.test(message)) {
      const shown = maskValues(message);
      return shown.length > 180 ? `${shown.slice(0, 177)}…` : shown;
    }
  }
  return null;
}

/** One failure per run+kind: two rules matching the same log must not count as two errors. */
export function dedupeFailures(failures: CiFailure[]): CiFailure[] {
  const seen = new Set<string>();
  return failures.filter((failure) => {
    const key = `${failure.runId}:${failure.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function failedStepNames(log: string): string[] {
  const steps: string[] = [];
  for (const raw of log.split(/\r?\n/)) {
    // `gh run view --log-failed` lines are "step<TAB>job<TAB>…"; the step is the first field
    // unless a plain log has no tabs, where the whole line is not a step name either.
    const fields = raw.split('\t');
    const name = fields.length >= 2 ? fields[0]?.trim() : '';
    if (name && !steps.includes(name)) steps.push(name);
  }
  return steps;
}
