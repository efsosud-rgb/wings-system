/**
 * SVG clipboard helpers
 */

const LOG_PREFIX = "[shotstack-studio:svg-clipboard]";

const SVG_MIME = "image/svg+xml";
const SVG_HEAD = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s/>]/i;

export function looksLikeSvg(text: string): boolean {
	return SVG_HEAD.test(text);
}

export async function readSvgFromClipboardItems(): Promise<string | null> {
	if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.read !== "function") {
		return null;
	}

	try {
		const items = await navigator.clipboard.read();
		for (const item of items) {
			if (item.types.includes(SVG_MIME)) {
				const blob = await item.getType(SVG_MIME);
				const text = await blob.text();
				if (looksLikeSvg(text)) return text;
			}
		}
	} catch (err) {
		console.warn(`${LOG_PREFIX} clipboard.read() failed`, err);
	}

	return null;
}

// Leading whitespace is accepted: the loader trims it and still treats the
// value as a data URL, so the markup would otherwise enter unsanitised.
const SVG_DATA_URL = /^\s*data:image\/svg\+xml(?:;[^,]*)?,/i;

/** Whether `url` is a `data:image/svg+xml` URL, whose payload is SVG markup. */
export function isSvgDataUrl(url: string): boolean {
	return SVG_DATA_URL.test(url);
}

/**
 * Decode the SVG markup carried by a `data:image/svg+xml` URL.
 *
 * Throws `InvalidSvgMarkupError` when the payload cannot be decoded: the same
 * rule as `sanitiseSvg`, an unreadable SVG is refused rather than passed on.
 */
export function decodeSvgDataUrl(url: string): string {
	const match = SVG_DATA_URL.exec(url);
	if (!match) throw new InvalidSvgMarkupError("decodeSvgDataUrl: not an SVG data URL");

	const data = url.slice(match[0].length);
	const params = match[0].slice("data:".length, -1);
	try {
		if (/;base64(?:;|$)/i.test(params)) {
			const binary = atob(data);
			const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
			return new TextDecoder().decode(bytes);
		}
		return decodeURIComponent(data);
	} catch {
		throw new InvalidSvgMarkupError("decodeSvgDataUrl: unreadable payload");
	}
}

/**
 * Sanitise the markup inside a `data:image/svg+xml` URL and return the URL
 * rebuilt around the clean copy. Call only when `isSvgDataUrl(url)` is true.
 * @internal
 */
export function sanitiseSvgInUrl(url: string): string {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitiseSvg(decodeSvgDataUrl(url)))}`;
}

const DANGEROUS_TAGS = ["script", "foreignObject"] as const;
const EVENT_HANDLER_ATTR = /^on/i;
const JS_URL = /^\s*javascript:/i;

/** Thrown when markup cannot be read as XML, so it cannot be sanitised. */
export class InvalidSvgMarkupError extends Error {
	constructor(reason: string) {
		super(`${LOG_PREFIX} ${reason}`);
		this.name = "InvalidSvgMarkupError";
	}
}

/**
 * Sanitise SVG markup before it enters the edit.
 *
 * Throws `InvalidSvgMarkupError` when the parser cannot read the markup: an
 * unsanitised copy must never be handed back (Wings: the upstream version
 * returned the input unchanged, turning a parse error into an XSS bypass).
 */
export function sanitiseSvg(markup: string): string {
	if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
		throw new Error(`${LOG_PREFIX} sanitiseSvg requires DOMParser/XMLSerializer; call this only in a browser context`);
	}

	const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
	if (doc.querySelector("parsererror")) {
		throw new InvalidSvgMarkupError("sanitiseSvg: parser error, refusing to accept unsanitised markup");
	}

	for (const tag of DANGEROUS_TAGS) {
		doc.querySelectorAll(tag).forEach(el => el.remove());
	}

	doc.querySelectorAll("*").forEach(el => {
		for (const attr of Array.from(el.attributes)) {
			if (EVENT_HANDLER_ATTR.test(attr.name)) {
				el.removeAttribute(attr.name);
			} else if ((attr.name === "href" || attr.name === "xlink:href") && JS_URL.test(attr.value)) {
				el.removeAttribute(attr.name);
			}
		}
	});

	return new XMLSerializer().serializeToString(doc);
}

export interface SvgIntrinsicSize {
	width?: number;
	height?: number;
}

/**
 * Pull width/height from an SVG, falling back to viewBox dimensions.
 */
export function parseSvgIntrinsicSize(markup: string): SvgIntrinsicSize {
	if (typeof DOMParser === "undefined") return {};

	const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
	if (doc.querySelector("parsererror")) return {};

	const svgEl = doc.querySelector("svg");
	if (!svgEl) return {};

	const parseLen = (val: string | null): number | undefined => {
		if (!val) return undefined;
		const num = parseFloat(val);
		return Number.isFinite(num) && num > 0 ? num : undefined;
	};

	const explicitWidth = parseLen(svgEl.getAttribute("width"));
	const explicitHeight = parseLen(svgEl.getAttribute("height"));
	if (explicitWidth !== undefined && explicitHeight !== undefined) {
		return { width: explicitWidth, height: explicitHeight };
	}

	const viewBox = svgEl.getAttribute("viewBox");
	if (viewBox) {
		const parts = viewBox
			.trim()
			.split(/[\s,]+/)
			.map(Number);
		if (parts.length === 4 && parts.every(Number.isFinite)) {
			const [, , vbW, vbH] = parts;
			return {
				width: explicitWidth ?? (vbW > 0 ? vbW : undefined),
				height: explicitHeight ?? (vbH > 0 ? vbH : undefined)
			};
		}
	}

	return { width: explicitWidth, height: explicitHeight };
}
