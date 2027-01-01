/**
 * URL validation tests.
 *
 * The preflight runs in the browser of whoever opens a project, so a clip from
 * a third party must not make it request a loopback, private or internal host.
 */

import { assertSafeAssetUrl, extractClipUrls, InvalidAssetUrlError } from "@core/url-validation";

describe("assertSafeAssetUrl", () => {
	it("refuses loopback, private, link-local and internal hosts", () => {
		const blocked = [
			"http://127.0.0.1:8080/secret.mp4",
			"http://127.1/secret.mp4",
			"http://localhost/secret.mp4",
			"http://app.localhost/secret.mp4",
			"http://10.1.2.3/x.mp4",
			"http://172.16.0.1/x.mp4",
			"http://172.31.255.255/x.mp4",
			"http://192.168.0.10/x.mp4",
			"http://169.254.169.254/latest/meta-data",
			"http://0.0.0.0/x.mp4",
			"http://100.64.0.1/x.mp4",
			"http://[::1]/x.mp4",
			"http://[fe80::1]/x.mp4",
			"http://[fd00::1]/x.mp4",
			"http://intranet/x.mp4",
			"http://printer.local/x.mp4",
			"http://db.internal/x.mp4"
		];

		for (const url of blocked) {
			expect(() => assertSafeAssetUrl(url)).toThrow(InvalidAssetUrlError);
		}
	});

	it("refuses URL spellings the browser normalises to an internal host", () => {
		// A regex on the raw text cannot see these; `new URL` normalises each to
		// http://127.0.0.1:8080/x.mp4 and the loader then requests it.
		const blocked = [
			" http://127.0.0.1:8080/x.mp4",
			"http:/127.0.0.1:8080/x.mp4",
			"http:127.0.0.1:8080/x.mp4",
			"http:\\127.0.0.1:8080\\x.mp4",
			"//127.0.0.1:8080/x.mp4",
			"http://localhost.:8080/x.mp4",
			"http://app.localhost.:8080/x.mp4",
			"http://printer.local./x.mp4",
			"http://127.0.0.1./x.mp4"
		];

		for (const url of blocked) {
			expect(() => assertSafeAssetUrl(url)).toThrow(InvalidAssetUrlError);
		}
	});

	it("collects the normalised spellings so the preflight sees them", () => {
		const urls = extractClipUrls({
			asset: { type: "video", src: " http://127.0.0.1:8080/x.mp4" } as never
		});
		expect(urls).toEqual([" http://127.0.0.1:8080/x.mp4"]);
	});

	it("accepts public hosts and non-http schemes", () => {
		const allowed = [
			"https://example.com/x.mp4",
			"https://bucket.s3.amazonaws.com/x.png",
			"http://172.32.0.1/x.mp4", // just outside 172.16/12
			"http://192.169.0.1/x.mp4",
			" https://example.com/x.mp4",
			"//example.com/x.mp4",
			"assets/poster.png",
			"wings-drive://abc",
			"alias://VIDEO",
			"data:image/png;base64,AAAA"
		];

		for (const url of allowed) {
			expect(() => assertSafeAssetUrl(url)).not.toThrow();
		}
	});
});
