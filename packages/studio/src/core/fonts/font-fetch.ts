/**
 * Downloading a font that a project names (131-A03, 131-A04).
 *
 * A font URL comes from the document, so it is treated as untrusted input:
 * only a public https address is followed, the download has a deadline and a
 * size cap, and the bytes must start with a real font signature before they
 * reach opentype.js or the browser's font registration. The result is cached
 * in a bounded map so opening many projects in one session cannot keep every
 * font's bytes in memory.
 * @internal
 */

import { checkUrlAllowed } from "@core/shared/url-policy";
import { SimpleLRUCache } from "@core/export/export-utils";

export const MAX_FONT_BYTES = 5 * 1024 * 1024;
export const FONT_FETCH_TIMEOUT_MS = 15_000;

/** True types start with `0001 0000`, OpenType/CFF with `OTTO`, woff/woff2 with `wOFF`/`wOF2`. */
const FONT_SIGNATURES = ["\u0000\u0001\u0000\u0000", "OTTO", "true", "ttcf", "wOFF", "wOF2"];

export function hasFontSignature(buffer: ArrayBuffer): boolean {
	if (buffer.byteLength < 4) return false;
	const head = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
	return FONT_SIGNATURES.includes(head);
}

export class FontFetchError extends Error {
	constructor(
		message: string,
		public readonly reason: string
	) {
		super(message);
		this.name = "FontFetchError";
	}
}

/**
 * Fetch a font with the address rule, a deadline, a size cap and a signature
 * check. Throws FontFetchError for every refusal; the caller decides the fallback.
 */
export async function fetchFontBytes(url: string): Promise<ArrayBuffer> {
	const policy = checkUrlAllowed(url, "font");
	if (!policy.allowed) {
		throw new FontFetchError(`Font address refused: ${policy.reason ?? "not an https address"}`, "url");
	}

	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), FONT_FETCH_TIMEOUT_MS);
	let response: Response;
	try {
		response = await fetch(url, { signal: controller.signal });
	} catch (error) {
		throw new FontFetchError(`Could not download the font: ${error instanceof Error ? error.message : String(error)}`, "network");
	} finally {
		clearTimeout(timeoutId);
	}

	if (!response.ok) {
		throw new FontFetchError(`Font download returned HTTP ${response.status}`, "http");
	}
	const declared = Number(response.headers?.get?.("content-length") ?? 0);
	if (declared > MAX_FONT_BYTES) {
		throw new FontFetchError("Font file is too large.", "size");
	}

	const buffer = await response.arrayBuffer();
	if (buffer.byteLength > MAX_FONT_BYTES) {
		throw new FontFetchError("Font file is too large.", "size");
	}
	if (!hasFontSignature(buffer)) {
		throw new FontFetchError("The file is not a supported font.", "signature");
	}
	return buffer;
}

/** Byte cache shared by both players, bounded so a long session cannot grow forever. */
export const fontBytesCache = new SimpleLRUCache<Promise<ArrayBuffer>>(50);
