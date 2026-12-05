// The last gate before the report is written: no e-mail, phone, CPF or bare long id leaves.
// A long number that is part of an instant ("2026-12-03T03:20:00") or of an execution id
// ("d-t116-20261203-0330") is ours, not a person's, so it is exempt.
export const ID_PREFIX = /[dt]-\w+-\d{8}-$/;
export const INSTANT = /^\d{4}-\d{2}-\d{2}T/;

export function isSafeLongNumber(run: string): boolean {
  return INSTANT.test(run) || ID_PREFIX.test(run);
}

const PERSONAL_DATA: { name: string; pattern: RegExp }[] = [
  { name: 'e-mail', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: 'CPF', pattern: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{14}\b/ },
];

// Brazilian phones: 55 + DDD + 8/9 digits, or an 8/9-digit local number with the usual separators
// ("11 91234-5678", "(11) 3456-7890", "3456-7890").
const PHONE_WITH_SEPARATOR =
  /(?<![\w-])(?:\+?55\s*)?(?:\(\d{2}\)|\d{2})?\s?9?\d{4}[-\s.]\d{4}\b|(?<![\w-])(?:\+?55\D{0,3})(?:\(?\d{2}\)?[\s-]?)?9?\d{4}[\s-]?\d{4}\b/;
// A bare 10+ digit run is an id (it may be 11 or 14 digits: CPF length, with no formatting), so it
// is refused unless it is part of a timestamp or this tool's own execution-id pattern.
const RUN_OF_DIGITS = /\d{10,}/g;
const PHONE = /(?:\+?55\s*)?\(?\d{2}\)?\s?9?\d{4}[\s.-]\d{4}\b/g;

export interface PersonalDataCheck {
  /** "e-mail", "CPF", "telefone" or "número longo". */
  kind: string;
  match: string;
}

/** The findings of the last gate, empty when the text is clean. */
export function findPersonalData(text: string): PersonalDataCheck[] {
  const found: PersonalDataCheck[] = [];
  for (const { name, pattern } of PERSONAL_DATA) {
    const match = pattern.exec(text);
    if (match) found.push({ kind: name, match: match[0].slice(0, 20) });
  }
  const phone = PHONE_WITH_SEPARATOR.exec(text);
  if (phone) found.push({ kind: 'telefone', match: phone[0] });
  for (const match of text.matchAll(RUN_OF_DIGITS)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    const after = text.slice(match.index + match[0].length);
    if (
      INSTANT.test(`${match[0]}${after}`) ||
      ID_PREFIX.test(before) ||
      PHONE.test(text.slice(Math.max(0, match.index - 16), match.index + match[0].length + 8))
    )
      continue;
    found.push({ kind: 'número longo', match: match[0] });
    break;
  }
  return found;
}

/**
 * A last gate: the report never leaves with an e-mail, a phone, a CPF or a bare long id. The
 * message names the kind only: writing the value would put the personal data in stderr and logs,
 * which is the very thing being refused.
 */
export function assertNoPersonalData(text: string): void {
  const [found] = findPersonalData(text);
  if (found)
    throw new Error(
      `o resumo teria dado pessoal (${found.kind}); confira os títulos dos PRs e as evidências da CI`,
    );
}
