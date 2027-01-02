/**
 * 151-A02 — `addClip`, `addTrack` and `addFont` preflight every http(s) address
 * the project names with a HEAD request from the person's own browser. Guarding
 * only the media toolbar left that path open, so a hand-edited project could
 * still probe an intranet host and read the answer from the field's error.
 */

import { assertAllowedAssetUrls } from "@core/url-validation";

describe("assertAllowedAssetUrls (151-A02)", () => {
	it("accepts public https and development loopback", () => {
		expect(() =>
			assertAllowedAssetUrls(["https://storage.wings.test/a.mp4", "http://localhost:5050/a.mp4"])
		).not.toThrow();
	});

	it.each([
		"http://10.1.2.3/a.mp4",
		"http://169.254.169.254/latest/meta-data",
		"https://192.168.0.10/a.mp4",
		"https://metadata.google.internal/computeMetadata/v1",
		"file:///etc/passwd",
		"javascript:alert(1)"
	])("refuses %s before the request", url => {
		expect(() => assertAllowedAssetUrls([url])).toThrow(/refused|accepted|public/i);
	});

	it("names the host and file, never a signed query", () => {
		const signed = "http://10.1.2.3/drive/reuniao.mp4?X-Amz-Signature=secret-token";
		expect(() => assertAllowedAssetUrls([signed])).toThrow(/10\.1\.2\.3\/reuniao\.mp4/);
		try {
			assertAllowedAssetUrls([signed]);
		} catch (error) {
			expect((error as Error).message).not.toContain("secret-token");
		}
	});
});