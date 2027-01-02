/**
 * Key names that would change an object's prototype instead of setting a value
 * (137-A01, 148-A05). A document, a theme or any JSON that reaches a merge
 * loop can carry them; no loop in the editor follows them.
 * @internal
 */

export const RESERVED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** True when the dot-separated key path touches one of those names. */
export function hasReservedKey(path: string): boolean {
	return path.split(".").some(part => RESERVED_OBJECT_KEYS.has(part));
}
