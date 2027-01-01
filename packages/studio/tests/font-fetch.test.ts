/**
 * 131-A03 / 131-A04 — a font URL from the document was fetched with no domain
 * rule, no size limit and no signature check, then handed to opentype.js; the
 * byte caches were static and unbounded. One helper now owns the rule.
 */

import { fetchFontBytes, hasFontSignature, fontBytesCache, MAX_FONT_BYTES } from "@core/fonts/font-fetch";

/** A buffer that starts with the TrueType signature. */
function ttf(size = 64): ArrayBuffer {
	const bytes = new Uint8Array(size);
	bytes.set([0, 1, 0, 0]);
	return bytes.buffer;
}

function response(body: ArrayBuffer, init: { ok?: boolean; status?: number; contentLength?: number } = {}) {
	const headers = new Map<string, string>();
	if (init.contentLength !== undefined) headers.set("content-length", String(init.contentLength));
	return {
		ok: init.ok ?? true,
		status: init.status ?? 200,
		headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
		arrayBuffer: async () => body
	};
}

describe("fetchFontBytes (131-A03, 131-A04)", () => {
	let fetchMock: Mock;

	beforeEach(() => {
		fetchMock = vi.fn().mockResolvedValue(response(ttf()));
		vi.stubGlobal("fetch", fetchMock);
		fontBytesCache.clear();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		fontBytesCache.clear();
	});

	it("accepts a public https font with a real signature", async () => {
		await expect(fetchFontBytes("https://cdn.test/a.ttf")).resolves.toBeInstanceOf(ArrayBuffer);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each(["javascript:alert(1)", "http://10.0.0.5/a.ttf", "http://169.254.169.254/a.ttf", "file:///a.ttf"])(
		"refuses %s without a request",
		async url => {
			await expect(fetchFontBytes(url)).rejects.toThrow(/refused/i);
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it("refuses a file larger than the cap before reading it", async () => {
		fetchMock.mockResolvedValue(response(ttf(), { contentLength: MAX_FONT_BYTES + 1 }));
		await expect(fetchFontBytes("https://cdn.test/big.ttf")).rejects.toThrow(/too large/i);
	});

	it("refuses a body larger than the cap when the header does not say so", async () => {
		// A server can omit (or understate) content-length, so the size is checked again once read.
		fetchMock.mockResolvedValue(response(ttf(MAX_FONT_BYTES + 1)));
		await expect(fetchFontBytes("https://cdn.test/big.ttf")).rejects.toThrow(/too large/i);
	});

	it("refuses a response that is not a font", async () => {
		const notAFont = new TextEncoder().encode("<html>not a font</html>").buffer as ArrayBuffer;
		fetchMock.mockResolvedValue(response(notAFont));
		await expect(fetchFontBytes("https://cdn.test/x.ttf")).rejects.toThrow(/not a supported font/i);
	});

	it("refuses an HTTP error", async () => {
		fetchMock.mockResolvedValue(response(ttf(), { ok: false, status: 404 }));
		await expect(fetchFontBytes("https://cdn.test/missing.ttf")).rejects.toThrow(/HTTP 404/);
	});

	it("hasFontSignature knows the four real font signatures", () => {
		for (const signature of ["\u0000\u0001\u0000\u0000", "OTTO", "true", "wOFF", "wOF2"]) {
			const bytes = new TextEncoder().encode(signature.padEnd(8, " ")).buffer as ArrayBuffer;
			expect(hasFontSignature(bytes)).toBe(true);
		}
		expect(hasFontSignature(new TextEncoder().encode("<svg").buffer as ArrayBuffer)).toBe(false);
	});

	it("keeps the byte cache bounded so a long session cannot grow forever", () => {
		expect(fontBytesCache["maxSize"]).toBeLessThanOrEqual(100);
	});
});
