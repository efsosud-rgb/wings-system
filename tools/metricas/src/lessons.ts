// Lessons notebooks from the week's executions (LICOES.md). Only the heading is quoted; the
// surrounding text is the author's context. The parser covers the formats the folders use today:
// "- 02/11/2026 — …", "- **02/12/2026 — …**", "## 03/12/2026 —", "## 2026-12-02 ·",
// "## N. Title" with the date in the file's H1 or in the folder name, and a markdown table row.
export interface Lesson {
  heading: string;
  source: string;
}

/** A notebook to read; `date` is the folder's day, used when the heading carries no date. */
export interface Notebook {
  executionId: string;
  markdown: string;
  date?: string;
}

const DATE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?)`;
// Heading, bullet or table row whose first cell starts with a date.
const DATED = new RegExp(
  String.raw`^(?:#{1,6}\s+|\s*[-*]\s+(?:\*\*)?|\|\s*)(` + DATE + String.raw`)(?!\d)`,
);
const NUMBERED = /^#{2,6}\s+\d+[.)]\s+\S/;
const H1_DATE = new RegExp(String.raw`(?:\(|—|-)\s*(` + DATE + String.raw`)\s*\)?\s*$`, 'm');
const FALLBACK_YEAR = 2000;

/** Lessons a notebook dates inside the week, as YYYY-MM-DD + heading. */
export function datedLessons(
  markdown: string,
  fallbackDate?: string,
): { date: string; heading: string }[] {
  const lessons: { date: string; heading: string }[] = [];
  const fileDate = titleDate(markdown) ?? fallbackDate ?? null;
  for (const line of markdown.split(/\r?\n/)) {
    const match = DATED.exec(line);
    if (match?.[1]) {
      lessons.push({ date: normaliseDate(match[1], fileDate), heading: headingText(line) });
      continue;
    }
    // "## 1. Title" carries the date only in the file, so every numbered item is a lesson there.
    if (NUMBERED.test(line)) {
      if (!fileDate) continue;
      lessons.push({ date: normaliseDate(fileDate, fileDate), heading: headingText(line) });
    }
  }
  return lessons;
}

/** Headings of the lessons that belong to this week; ids are deduplicated across executions. */
export function weeklyLessons(
  notebooks: Notebook[],
  week: { startDate: string; endDate: string },
): Lesson[] {
  const byHeading = new Map<string, Lesson>();
  for (const notebook of notebooks) {
    for (const lesson of datedLessons(notebook.markdown, notebook.date)) {
      if (lesson.date < week.startDate || lesson.date >= week.endDate || !lesson.heading) continue;
      // The same lesson quoted in two notebooks is reported once, by its heading.
      const key = lesson.heading.toLowerCase();
      if (!byHeading.has(key))
        byHeading.set(key, { heading: lesson.heading, source: notebook.executionId });
    }
  }
  return [...byHeading.values()].sort((a, b) => a.heading.localeCompare(b.heading, 'pt-BR'));
}

/** The first date in the file's title ("# Lições … (03/12/2026)"), if it has one. */
function titleDate(markdown: string): string | null {
  const title = /^#\s+.+$/m.exec(markdown)?.[0];
  return title ? (H1_DATE.exec(title)?.[1] ?? null) : null;
}

function normaliseDate(value: string, fallback: string | null): string {
  if (value.includes('-')) return value;
  const parts = value.split('/');
  const [day = '', month = '', year = ''] = parts;
  const fallbackYear = fallback?.slice(0, 4) ?? String(FALLBACK_YEAR);
  return `${year || fallbackYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function headingText(line: string): string {
  // "- **02/12/2026 — the title.** **Regra:** …" keeps only the title; a table row keeps its date
  // cell only ("| 01/11/2026 | title | Regra | …").
  const flat = (line.replace(/^\s*\|/, '').split('|')[0] ?? '')
    .replace(/^\s*(?:#{1,6}|[-*])\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A table row's last cell is the rule: drop it before picking the title cell.
  const cells = line.trim().startsWith('|')
    ? (line
        .replace(/^\s*\|/, '')
        .split('|')
        .slice(1)
        .join(' / ') ?? '')
    : flat;
  const title = (cells || flat).split(/\s(?:Regra|Rule|Automação possível)\s*:/)[0] ?? flat;
  // A heading that is only a date ("## 03/12/2026 —") keeps the line's first sentence then.
  const stripped = title.replace(/^[\d/.-]+\s*(?:[—·:-]\s*)?/, '').trim();
  const source = stripped || title;
  const sentence = /^(.+?[.!?])(\s|$)/.exec(source)?.[1] ?? source;
  const text = sentence.replace(/[.;–—-]+$/, '').trim();
  return text.length > 120 ? `${text.slice(0, 117).trimEnd()}…` : text;
}
