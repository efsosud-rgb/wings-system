/**
 * 156-A02 / 139-A04 — a pre-signed link grants access to the file by itself,
 * so an error message or a log line must never carry it. The message names
 * the host and the file only; the token in the query string is dropped.
 */

import { redactUrl } from "@core/shared/url-policy";
import { InvalidAssetUrlError } from "@core/url-validation";

const SIGNED = "https://bucket.example.com/drive/2026-09/entrevista.mp4?X-Amz-Signature=deadbeef&X-Amz-Credential=token";

describe("redactUrl", () => {
	it("keeps host and file name and drops the query token", () => {
		expect(redactUrl(SIGNED)).toBe("bucket.example.com/entrevista.mp4");
	});

	it("drops userinfo, port and intermediate folders", () => {
		expect(redactUrl("https://user:pass@cdn.example.com:8443/a/b/c.png?sig=1")).toBe("cdn.example.com/c.png");
	});

	it("does not echo an unparsable value", () => {
		expect(redactUrl("not an address with ?token=abc")).toBe("(endereço inválido)");
	});
});

describe("InvalidAssetUrlError message (156-A02)", () => {
	it("never puts the signed address in the message shown to the user", () => {
		const error = new InvalidAssetUrlError(SIGNED, 404, "HTTP 404");
		expect(error.message).not.toContain("X-Amz-Signature");
		expect(error.message).not.toContain("?");
		expect(error.message).toContain("bucket.example.com/entrevista.mp4");
		// The caller may still need the full value, but only on the property.
		expect(error.url).toBe(SIGNED);
	});
});
