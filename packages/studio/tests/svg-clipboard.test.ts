/**
 * @jest-environment jsdom
 */

import {
	InvalidSvgMarkupError,
	decodeSvgDataUrl,
	isSvgDataUrl,
	looksLikeSvg,
	parseSvgIntrinsicSize,
	readSvgFromClipboardItems,
	sanitiseSvg,
	sanitiseSvgInUrl
} from "@core/clipboard/svg-clipboard";

describe("readSvgFromClipboardItems", () => {
	const originalClipboard = navigator.clipboard;

	afterEach(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: originalClipboard,
			configurable: true
		});
	});

	function setClipboard(impl: Partial<Clipboard>): void {
		Object.defineProperty(navigator, "clipboard", {
			value: impl,
			configurable: true
		});
	}

	it("returns null when clipboard.read API is unavailable", async () => {
		setClipboard(undefined as unknown as Clipboard);
		expect(await readSvgFromClipboardItems()).toBeNull();
	});

	it("returns SVG markup from an svg+xml ClipboardItem", async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
		const blob = { text: vi.fn().mockResolvedValue(svg) };
		setClipboard({
			read: vi.fn().mockResolvedValue([
				{
					types: ["image/svg+xml"],
					getType: vi.fn().mockResolvedValue(blob)
				}
			])
		} as unknown as Clipboard);

		expect(await readSvgFromClipboardItems()).toBe(svg);
	});

	it("returns null when no svg+xml MIME item is present", async () => {
		setClipboard({
			read: vi.fn().mockResolvedValue([{ types: ["text/plain"], getType: vi.fn() }])
		} as unknown as Clipboard);

		expect(await readSvgFromClipboardItems()).toBeNull();
	});

	it("returns null when MIME blob doesn't actually contain valid SVG markup", async () => {
		const blob = { text: vi.fn().mockResolvedValue("garbage") };
		setClipboard({
			read: vi.fn().mockResolvedValue([{ types: ["image/svg+xml"], getType: vi.fn().mockResolvedValue(blob) }])
		} as unknown as Clipboard);

		expect(await readSvgFromClipboardItems()).toBeNull();
	});

	it("logs a warning and returns null when clipboard.read() throws", async () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation();
		setClipboard({
			read: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"))
		} as unknown as Clipboard);

		expect(await readSvgFromClipboardItems()).toBeNull();
		// Wings: jsdom's DOMException is not an instance of Node's Error under Vitest.
		expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("clipboard.read()"), expect.anything());
		warnSpy.mockRestore();
	});
});

describe("looksLikeSvg", () => {
	it("matches a plain <svg> element", () => {
		expect(looksLikeSvg('<svg viewBox="0 0 1 1"><rect/></svg>')).toBe(true);
	});

	it("matches SVG markup with an XML declaration prefix", () => {
		expect(looksLikeSvg('<?xml version="1.0"?><svg viewBox="0 0 10 10"><rect/></svg>')).toBe(true);
	});

	it("matches SVG markup with a DOCTYPE prefix", () => {
		const svg =
			'<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg viewBox="0 0 10 10"><rect/></svg>';
		expect(looksLikeSvg(svg)).toBe(true);
	});

	it("matches SVG markup with leading whitespace and comments", () => {
		expect(looksLikeSvg("  <!-- a comment --> <svg/>")).toBe(true);
	});

	it("does not match arbitrary text", () => {
		expect(looksLikeSvg("hello world")).toBe(false);
	});

	it("does not match JSON", () => {
		expect(looksLikeSvg('{"asset":{"type":"image"}}')).toBe(false);
	});
});

describe("sanitiseSvg", () => {
	it("removes <script> elements", () => {
		const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>';
		const clean = sanitiseSvg(dirty);
		expect(clean).not.toMatch(/<script/i);
		expect(clean).toMatch(/<rect/);
	});

	it("removes <foreignObject> elements", () => {
		const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><iframe src="evil"/></foreignObject><rect/></svg>';
		const clean = sanitiseSvg(dirty);
		expect(clean).not.toMatch(/foreignObject/i);
		expect(clean).not.toMatch(/iframe/);
	});

	it("strips on* event handler attributes", () => {
		const dirty = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect onclick="x()"/></svg>';
		const clean = sanitiseSvg(dirty);
		expect(clean).not.toMatch(/onload=/i);
		expect(clean).not.toMatch(/onclick=/i);
	});

	it("strips javascript: hrefs", () => {
		const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>';
		const clean = sanitiseSvg(dirty);
		expect(clean).not.toMatch(/javascript:/i);
	});

	it("preserves benign markup", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/></svg>';
		const clean = sanitiseSvg(svg);
		expect(clean).toMatch(/viewBox="0 0 100 100"/);
		expect(clean).toMatch(/<rect/);
		expect(clean).toMatch(/fill="red"/);
	});

	it("refuses markup the parser cannot read instead of returning it unsanitised", () => {
		// Upstream returned the input unchanged here, so a deliberately malformed
		// SVG (a `script` after a broken close tag) entered the edit untouched.
		const garbage = '<svg><<not really svg <script>alert(1)</script>';
		expect(() => sanitiseSvg(garbage)).toThrow(InvalidSvgMarkupError);
	});
});

describe("SVG data URLs", () => {
	const dirty = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>';

	it("recognises only data:image/svg+xml addresses", () => {
		expect(isSvgDataUrl("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E")).toBe(true);
		// The loader trims the space and still loads it as a data URL.
		expect(isSvgDataUrl(" data:image/svg+xml,%3Csvg%2F%3E")).toBe(true);
		expect(isSvgDataUrl("data:image/png;base64,AAAA")).toBe(false);
		expect(isSvgDataUrl("https://example.com/a.svg")).toBe(false);
	});

	it("decodes percent-encoded and base64 payloads", () => {
		const plain = `data:image/svg+xml,${encodeURIComponent(dirty)}`;
		const base64 = `data:image/svg+xml;base64,${btoa(dirty)}`;
		expect(decodeSvgDataUrl(plain)).toBe(dirty);
		expect(decodeSvgDataUrl(base64)).toBe(dirty);
	});

	it("sanitises the markup inside the URL, so a script never survives the round trip", () => {
		const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(dirty)}`;
		const clean = sanitiseSvgInUrl(url);
		expect(clean.startsWith("data:image/svg+xml")).toBe(true);
		expect(decodeSvgDataUrl(clean)).not.toMatch(/<script/i);
		expect(decodeSvgDataUrl(clean)).toMatch(/<rect/);
	});

	it("refuses a payload that cannot be decoded", () => {
		expect(() => decodeSvgDataUrl("data:image/svg+xml,%E0%A4%A")).toThrow(InvalidSvgMarkupError);
	});
});

describe("parseSvgIntrinsicSize", () => {
	it("reads explicit width/height attributes", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect/></svg>';
		expect(parseSvgIntrinsicSize(svg)).toEqual({ width: 320, height: 180 });
	});

	it("falls back to viewBox dimensions when width/height absent", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect/></svg>';
		expect(parseSvgIntrinsicSize(svg)).toEqual({ width: 640, height: 360 });
	});

	it("strips px units from width/height attributes", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120px" height="80px"><rect/></svg>';
		expect(parseSvgIntrinsicSize(svg)).toEqual({ width: 120, height: 80 });
	});

	it("returns empty object when SVG has no size info", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
		expect(parseSvgIntrinsicSize(svg)).toEqual({});
	});

	it("returns empty object for unparseable markup", () => {
		expect(parseSvgIntrinsicSize("not svg")).toEqual({});
	});

	it("handles comma-separated viewBox values", () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0,0,200,100"><rect/></svg>';
		expect(parseSvgIntrinsicSize(svg)).toEqual({ width: 200, height: 100 });
	});
});
