/**
 * 146-A01 (alta) — the woff2 helper is downloaded from a public CDN and run
 * with `new Function`. Without an integrity check, anything controlling that
 * URL (hijacked CDN, swapped package, tampered network) executes in the
 * editor. This pins the refusal: a payload whose SHA-256 does not match the
 * pinned one never reaches `new Function`.
 */

import { FontLoadParser, sha256Hex } from "@loaders/font-load-parser";

vi.mock("pixi.js", () => ({
	ExtensionType: { LoadParser: "loadParser" },
	LoaderParserPriority: { High: 0 }
}));

/** Reach the private loader without loading a real font. */
const loadHelper = (parser: FontLoadParser): Promise<void> =>
	(parser as unknown as { loadWoff2Decompressor(): Promise<void> }).loadWoff2Decompressor();

describe("FontLoadParser woff2 helper integrity (146-A01)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		delete (globalThis as { __pwned?: boolean }).__pwned;
	});

	it("refuses to execute a helper whose hash does not match the pinned one", async () => {
		// A malicious response: same URL, different bytes.
		const payload = 'window.__pwned = true; var Module = { onRuntimeInitialized: function () {} };';
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: true, status: 200, text: async () => payload }))
		);

		await expect(loadHelper(new FontLoadParser())).rejects.toThrow(/integrity check/i);
		expect((globalThis as { __pwned?: boolean }).__pwned).toBeUndefined();
	});

	it("gives up on a helper that never answers (timeout, not a hung promise)", async () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal(
				"fetch",
				vi.fn(
					(_url: string, init?: { signal?: AbortSignal }) =>
						new Promise((_resolve, reject) => {
							init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
						})
				)
			);

			const pending = loadHelper(new FontLoadParser());
			const assertion = expect(pending).rejects.toThrow(/could not download/i);
			await vi.advanceTimersByTimeAsync(20_000);
			await assertion;
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("sha256Hex", () => {
	it("matches a known digest", async () => {
		expect(await sha256Hex("hello")).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
	});
});
