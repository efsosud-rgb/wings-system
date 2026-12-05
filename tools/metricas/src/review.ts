// Independent-review verdicts. The reviewer (modelo do revisor) writes "VEREDITO: APROVADO",
// "APROVADO COM RESSALVAS" or "REPROVADO" as the first meaningful line; when it forgets, the
// first "primeira revisão" mention decides. Anything else is "desconhecido", never a guess.
export const VERDICTS = [
  'aprovado',
  'aprovado_com_ressalvas',
  'reprovado',
  'desconhecido',
] as const;

export type Verdict = (typeof VERDICTS)[number];

export interface ReviewResult {
  verdict: Verdict;
  /** One line: every blocker's title, or the reason the verdict could not be read. */
  reason: string;
}

const VERDICT_LINE = /^\W*(?:VEREDITO|VERDICT)\s*:\s*\**\s*(.+?)\s*\**\s*$/i;
// Blockers are sometimes "## Bloqueios" with "1." items, sometimes "### B1." headings.
const SECTION_END = /^#{2,6}\s/;

export function verdictOf(text: string): Verdict {
  const words = verdictWords(text);
  if (/REPROV/i.test(words)) return 'reprovado';
  if (/COM\s+RESSALVAS/i.test(words)) return 'aprovado_com_ressalvas';
  if (/^APROV/i.test(words)) return 'aprovado';
  return 'desconhecido';
}

export function reviewOf(text: string): ReviewResult {
  const verdict = verdictOf(text);
  const blockers = blockerTitles(text);
  if (verdict === 'desconhecido') {
    return { verdict, reason: 'sem a linha VEREDITO no arquivo de revisão' };
  }
  if (blockers.length > 0) return { verdict, reason: blockers.join('; ') };
  if (verdict === 'reprovado') return { verdict, reason: 'reprovado sem bloqueio listado' };
  // A ressalva explains a "com ressalvas" when the reviewer listed none.
  const caution = firstRessalvaTitle(text);
  return {
    verdict,
    reason: caution ?? (verdict === 'aprovado' ? 'sem bloqueio nem ressalva' : '—'),
  };
}

function verdictWords(text: string): string {
  let fallback = '';
  for (const line of text.split(/\r?\n/)) {
    const match = VERDICT_LINE.exec(line);
    if (match?.[1]) return match[1];
    if (!fallback && /primeira revisão/i.test(line)) {
      fallback = /reprov/i.test(line) ? 'REPROVADO' : 'APROVADO';
    }
  }
  return fallback;
}

/** Titles of the numbered or bulleted items under the first "Bloqueios" heading. */
export function blockerTitles(text: string): string[] {
  return sectionTitles(text, /bloqueios?|^bloqueio/i);
}

function firstRessalvaTitle(text: string): string | null {
  return sectionTitles(text, /ressalvas?/i)[0] ?? null;
}

function sectionTitles(text: string, heading: RegExp): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => SECTION_END.test(line) && heading.test(line));
  if (start === -1) return [];
  const titles: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const heading = /^#{3,6}\s+(?:[A-Z]\d+[.)]?\s*:?-?\s*)?(.*\S)\s*$/.exec(line);
    if (heading?.[1]) {
      titles.push(oneLine(heading[1]));
      continue;
    }
    if (SECTION_END.test(line)) break;
    const item = /^\s*(?:\d+[.)]|[-*])\s+(.*\S)\s*$/.exec(line);
    if (!item?.[1]) continue;
    // "Nenhum." and similar mean "no blockers at all".
    if (/^nenhum\b/i.test(item[1]) && titles.length === 0) return [];
    titles.push(oneLine(item[1]));
  }
  return titles;
}

export function oneLine(text: string): string {
  // The first sentence that is a real one: "1.2" and "PR #99" do not end a sentence.
  const flat = text.replace(/\s+/g, ' ').trim();
  const sentence = /^(.+?[.!?])(?:\s+[A-ZÀ-Ý(]|$)/.exec(flat)?.[1] ?? flat;
  return sentence.length <= 140 ? sentence : `${sentence.slice(0, 137).trimEnd()}…`;
}

/** "Nenhum bloqueio." in prose counts as no blocker too. */
export function hasNoBlockers(text: string): boolean {
  return blockerTitles(text).length === 0;
}

/** The line approved-or-rejected reviews are decided on: the first blocker, else the ressalva. */
export function verdictForFinalCommit(
  reviews: { round: number; text: string; sha: string | null }[],
): {
  round: number;
  sha: string | null;
  result: ReviewResult;
} | null {
  const last = [...reviews].sort((a, b) => a.round - b.round).at(-1);
  return last ? { round: last.round, sha: last.sha, result: reviewOf(last.text) } : null;
}
