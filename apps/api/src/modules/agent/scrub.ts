/**
 * The agent never sees a token or a person's CPF, CNPJ or phone.
 *
 * The read tools select only columns that cannot hold one. This is the second
 * line: free text — what a person typed into the chat or the builder, an
 * alert's detail, a campaign name — passes through here before it reaches the
 * model or is stored.
 *
 * A bare run of digits is not hidden by its length: campaign and account ids are
 * digit runs too, and the agent needs them. An 11-digit run goes only when it
 * passes the CPF check digits; a 14-character CNPJ goes only when it passes the
 * CNPJ check digits; a bare phone goes only when it is 55/DDD plus an 8- or
 * 9-digit number with a real DDD, so "120252124379960076" and a 10-digit account
 * id stay.
 */

import { DDD_REGIONS, isValidCnpj, isValidCpf } from '@wings/shared';

/** A full e-mail address: its local part may hold digits, so it is hidden as a whole. */
export const EMAIL_PATTERN = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;

const PATTERNS: [RegExp, string][] = [
  // CPF, formatted: 123.456.789-09
  [/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF removido]'],
  // CNPJ, formatted: 12.345.678/0001-95
  [/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, '[CNPJ removido]'],
  // Brazilian phones: +55 11 91234-5678, (11) 91234-5678, 11 1234-5678, +5511912345678
  [/\+55[\s.-]?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g, '[telefone removido]'],
  [/\(?\b\d{2}\)?[\s.-]?9?\d{4}-\d{4}\b/g, '[telefone removido]'],
  // E-mail addresses are personal data too.
  [EMAIL_PATTERN, '[e-mail removido]'],
];

/** A bare 11-digit CPF or 14-character CNPJ, hidden only when the check digits confirm it. */
const BARE_CPF = /(?<![\dA-Za-z.])\d{11}(?![\dA-Za-z])/g;
const BARE_CNPJ = /(?<![\dA-Za-z.])[0-9A-Z]{14}(?![\dA-Za-z])/g;
/** A bare CPF/CNPJ glued to a letter or a dot ("cpf.52998224725"): still the document, hidden too. */
const GLUED_CPF = /(?<=[A-Za-z.])\d{11}(?![\dA-Za-z])/g;
const GLUED_CNPJ = /(?<=[A-Za-z.])\d{14}(?![\dA-Za-z])/g;
/**
 * A Brazilian phone with no punctuation at all: 55 + DDD + 8 or 9 digits, or DDD + the
 * number. The first digit after the DDD separates a mobile (9) from a landline (2–5), and
 * the DDD has to be a real one. A 10-digit id that falls in this shape (DDD + a landline
 * prefix) cannot be told apart from a phone here, so the caller's own text is the only
 * clue; when it matters, the id's surroundings have to say so.
 */
const BARE_PHONE = /(?<!\d)\d{10,13}(?!\d)/g;

const VALID_DDDS = new Set(Object.keys(DDD_REGIONS));

/** True for a run of digits that is a Brazilian number: 55 + DDD + 8/9, or DDD + 8/9. */
export function looksLikeBarePhone(digits: string): boolean {
  const national = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (national.length !== 10 && national.length !== 11) return false;
  const ddd = national.slice(0, 2);
  if (!VALID_DDDS.has(ddd)) return false;
  const first = national.charAt(2);
  return national.length === 11 ? first === '9' : /^[2-5]$/.test(first);
}

/** Hides a bare CPF/CNPJ/phone, or keeps a run that is an id the agent needs. */
function scrubBareDigits(text: string): string {
  const cpfAndCnpj = text
    .replace(BARE_CPF, (run) => (isValidCpf(run) ? '[CPF removido]' : run))
    .replace(BARE_CNPJ, (run) => (isValidCnpj(run) ? '[CNPJ removido]' : run))
    .replace(GLUED_CPF, (run) => (isValidCpf(run) ? '[CPF removido]' : run))
    .replace(GLUED_CNPJ, (run) => (isValidCnpj(run) ? '[CNPJ removido]' : run));
  // A number with a letter is a CNPJ or a code, never a phone, so the phone rule skips it.
  return cpfAndCnpj.replace(BARE_PHONE, (run) =>
    looksLikeBarePhone(run) ? '[telefone removido]' : run,
  );
}

/**
 * Credentials: Meta (EAA…), OpenRouter/OpenAI-style (sk-…), bearer values, and any
 * long unbroken secret-looking run that mixes letters and digits.
 */
const TOKENS: [RegExp, string][] = [
  [/\bEAA[A-Za-z0-9]{20,}\b/g, '[token removido]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[token removido]'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, '[token removido]'],
  [/\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}\b/g, '[token removido]'],
];

export function scrubSensitive(text: string): string {
  const formatted = PATTERNS.reduce(
    (result, [pattern, label]) => result.replace(pattern, label),
    text,
  );
  // Before the bare digits: a token's own digit runs are not a phone.
  const withoutTokens = TOKENS.reduce(
    (result, [pattern, label]) => result.replace(pattern, label),
    formatted,
  );
  return scrubBareDigits(withoutTokens);
}

/** Scrubs every string inside a JSON-like value; keys are left as they are. */
export function scrubDeep<T>(value: T): T {
  if (typeof value === 'string') return scrubSensitive(value) as T;
  if (Array.isArray(value)) return value.map(scrubDeep) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, scrubDeep(item)]),
    ) as T;
  }
  return value;
}
