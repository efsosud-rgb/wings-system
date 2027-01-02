/**
 * One address rule for every value that comes from a document, a project or
 * the user: https only, no intranet host, no internal IP. The editor's own
 * blob: image sources and the development server on loopback are the only
 * exceptions.
 */

import { checkUrlAllowed, isUrlAllowed } from "@core/shared/url-policy";

describe("checkUrlAllowed", () => {
	it.each([
		"https://cdn.example.com/a.mp4",
		"https://r2.example.com/x?sig=abc",
		"https://storage.googleapis.com/b/x.png"
	])("accepts a public https address (%s)", url => {
		expect(checkUrlAllowed(url)).toEqual({ allowed: true });
	});

	it.each([
		["javascript:alert(1)", /https/],
		["data:text/html,<script>", /https/],
		["file:///etc/passwd", /https/],
		["ftp://example.com/a", /https/],
		["http://example.com/a.mp4", /https/]
	])("refuses a non-https scheme (%s)", (url, reason) => {
		const result = checkUrlAllowed(url);
		expect(result.allowed).toBe(false);
		expect(result.reason).toMatch(reason);
	});

	it.each([
		"https://127.0.0.1/a.png",
		"https://10.1.2.3/a.png",
		"https://169.254.169.254/latest/meta-data",
		"https://192.168.0.10/a.png",
		"https://172.16.5.5/a.png",
		"http://169.254.169.254/latest/meta-data",
		"https://intranet/a.png",
		"https://metadata.google.internal/computeMetadata"
	])("refuses an internal or intranet host (%s)", url => {
		expect(checkUrlAllowed(url).allowed).toBe(false);
	});

	it("allows the development server on loopback over http", () => {
		expect(checkUrlAllowed("http://localhost:5173/api/drive/blob?t=x").allowed).toBe(true);
		expect(checkUrlAllowed("http://127.0.0.1:3000/api/drive/blob?t=x").allowed).toBe(true);
	});

	it("refuses an invalid or empty address", () => {
		expect(checkUrlAllowed("not a url").allowed).toBe(false);
		expect(checkUrlAllowed("").allowed).toBe(false);
	});

	it("allows blob: only for image sources", () => {
		expect(checkUrlAllowed("blob:https://wingssystem.online/1234", "image").allowed).toBe(true);
		expect(checkUrlAllowed("blob:https://wingssystem.online/1234", "media").allowed).toBe(false);
		// A generation input is fetched by the server, which cannot resolve a browser blob.
		expect(checkUrlAllowed("blob:https://wingssystem.online/1234", "asset").allowed).toBe(false);
	});

	it("isUrlAllowed is the boolean of the same rule", () => {
		expect(isUrlAllowed("https://cdn.example.com/a.mp4")).toBe(true);
		expect(isUrlAllowed("javascript:alert(1)")).toBe(false);
	});
});
