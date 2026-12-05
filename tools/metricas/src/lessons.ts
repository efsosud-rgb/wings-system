// Lessons notebooks from the week's executions (LICOES.md) and the repository notebook
// (docs/licoes.md). Only the heading is quoted; the surrounding text is the author's context.
export const NOTEBOOK_PATH = 'docs/licoes.md';

export interface Lesson {
  heading: string;
  source: string;
}

const DATED = /^(?:#{2,3}\s+|\s*[-*]\s+\*\*)(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/;

/** Lessons a notebook file dates inside the week, as YYYY-MM-DD + heading. */
export function datedLessons(markdown: string): { date: string; heading: string }[] {
  const lessons: { date: string; heading: string }[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = DATED.exec(line);
    if (!match?.[1]) continue;
    lessons.push({ date: normaliseDate(match[1]), heading: headingText(line) });
  }
  return lessons;
}

/** Headings of the lessons that belong to this week; ids are deduplicated across executions. */
export function weeklyLessons(
  notebooks: { executionId: string; markdown: string }[],
  week: { startDate: string; endDate: string },
): Lesson[] {
  const byHeading = new Map<string, Lesson>();
  for (const notebook of notebooks) {
    for (const lesson of datedLessons(notebook.markdown)) {
      if (lesson.date < week.startDate || lesson.date >= week.endDate || !lesson.heading) continue;
      // The same lesson quoted in two notebooks is reported once, by its heading.
      const key = lesson.heading.toLowerCase();
      if (!byHeading.has(key))
        byHeading.set(key, { heading: lesson.heading, source: notebook.executionId });
    }
  }
  return [...byHeading.values()].sort((a, b) => a.heading.localeCompare(b.heading, 'pt-BR'));
}

function normaliseDate(value: string): string {
  if (value.includes('-')) return value;
  const [day = '', month = '', year = ''] = value.split('/');
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function headingText(line: string): string {
  // "- **02/12/2026 — the title.** **Regra:** …" keeps only the title.
  const flat = line
    .replace(/^\s*(?:#{2,3}|[-*])\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const title = flat.split(/\s(?:Regra|Rule|Automação possível)\s*:/)[0] ?? flat;
  // A heading that is only a date ("## 03/12/2026 —") keeps the line's first sentence then.
  const stripped = title.replace(/^[\d/.-]+\s*(?:[—·:-]\s*)?/, '').trim();
  const source = stripped || title;
  const sentence = /^(.+?[.!?])(\s|$)/.exec(source)?.[1] ?? source;
  const text = sentence.replace(/[.;–—-]+$/, '').trim();
  return text.length > 120 ? `${text.slice(0, 117).trimEnd()}…` : text;
}
