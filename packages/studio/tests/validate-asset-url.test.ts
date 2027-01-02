/**
 * 151-A02 — `validateAssetUrl` only checked "is this a valid URL?" and then
 * fired a HEAD request from the user's browser. Any intranet address could be
 * probed from the field, and a javascript:/file: link was written into the
 * asset. It now applies the same address rule as everything else and never
 * reaches the network for a refused value.
 */

import { validateAssetUrl } from "@core/shared/utils";

describe("validateAssetUrl (151-A02)", () => {
	let fetchMock: Mock;

	beforeEach(() => {
		fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, statusText: "OK" });
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("accepts a public https address after the HEAD check", async () => {
		await expect(validateAssetUrl("https://cdn.example.com/a.mp4")).resolves.toEqual({ valid: true });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it.each([
		"javascript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"file:///etc/passwd",
		"http://10.0.0.5/a.mp4",
		"http://169.254.169.254/latest/meta-data",
		"https://192.168.1.1/a.png"
	])("refuses %s without making the browser request", async url => {
		const result = await validateAssetUrl(url);

		expect(result.valid).toBe(false);
		expect(result.error).toBeTruthy();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
