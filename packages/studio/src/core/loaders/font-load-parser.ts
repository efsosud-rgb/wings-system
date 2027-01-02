import * as opentype from "opentype.js";
import * as pixi from "pixi.js";

type Woff2Decompressor = {
	decompress: (buffer: ArrayBuffer) => ArrayBuffer;
	onRuntimeInitialized: (value: unknown) => void;
};

/** Upstream helper that turns woff2 into ttf; executed in the page, so it must match this hash. */
const WOFF2_BINDING_URL = "https://unpkg.com/wawoff2@2.0.1/build/decompress_binding.js";
const WOFF2_BINDING_SHA256 = "112a89e7497a856698103e2ce530d2b6fc27668c0cd56f45bcbf7850d73b7c2b";
const WOFF2_BINDING_TIMEOUT_MS = 15_000;

/** Lowercase hex SHA-256 of a text payload, as the integrity check compares it. */
export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * opentype.js 1.3.5 splits the naming table by platform (`names.windows.fontFamily`,
 * `names.macintosh.fontFamily`); the flat `names.fontFamily` its types describe isn't
 * always present, so a Windows-only font would otherwise crash the parse.
 */
export function readFamilyName(font: opentype.Font): string {
	// Cast past @types/opentype.js, which only knows the flat shape.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const names = font.names as any;
	const family = names.fontFamily ?? names.windows?.fontFamily ?? names.macintosh?.fontFamily ?? {};
	const familyName = family.en ?? family[Object.keys(family)[0]];
	if (!familyName) {
		throw new Error(`Font has no readable family name; name tables present: ${Object.keys(names).join(", ") || "none"}`);
	}
	return familyName;
}

export class FontLoadParser implements pixi.LoaderParser<FontFace | null> {
	public static readonly Name = "FontLoadParser";

	public id: string;
	public name: string;
	public extension: pixi.ExtensionFormat;
	private validFontExtensions: string[];

	private woff2Decompressor: Woff2Decompressor | null;

	constructor() {
		this.id = FontLoadParser.Name;
		this.name = FontLoadParser.Name;
		this.extension = {
			type: [pixi.ExtensionType.LoadParser],
			priority: pixi.LoaderParserPriority.High,
			ref: null
		};
		this.validFontExtensions = ["ttf", "otf", "woff", "woff2"];
		this.woff2Decompressor = null;
	}

	public test(url: string): boolean {
		const extension = url.split("?")[0]?.split(".").pop()?.toLowerCase() ?? "";
		return this.validFontExtensions.includes(extension);
	}

	public async load(url: string, _?: pixi.ResolvedAsset<FontFace>, __?: pixi.Loader): Promise<FontFace | null> {
		const extension = url.split("?")[0]?.split(".").pop()?.toLowerCase() ?? "";
		const buffer = await fetch(url).then(res => res.arrayBuffer());

		if (extension !== "woff2") {
			const font = opentype.parse(new Uint8Array(buffer).buffer);
			const familyName = readFamilyName(font);

			const fontFace = new FontFace(familyName, `url(${url})`);
			await fontFace.load();

			document.fonts.add(fontFace);
			return fontFace;
		}

		await this.loadWoff2Decompressor();
		if (!this.woff2Decompressor) {
			throw new Error("Cannot initialize Woff2 decompressor.");
		}

		const decompressed = this.woff2Decompressor.decompress(buffer);

		const font = opentype.parse(new Uint8Array(decompressed).buffer);
		const familyName = readFamilyName(font);

		const blob = new Blob([decompressed], { type: "font/ttf" });
		const blobUrl = URL.createObjectURL(blob);

		const fontFace = new FontFace(familyName, `url(${blobUrl})`);
		await fontFace.load();

		document.fonts.add(fontFace);
		return fontFace;
	}

	private async loadWoff2Decompressor(): Promise<void> {
		if (this.woff2Decompressor) {
			return;
		}

		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), WOFF2_BINDING_TIMEOUT_MS);
		let bindingsSource: string;
		try {
			const response = await fetch(WOFF2_BINDING_URL, { signal: controller.signal });
			if (!response.ok) throw new Error(`Woff2 helper returned HTTP ${response.status}`);
			bindingsSource = await response.text();
		} catch (error) {
			throw new Error(`Could not download the Woff2 helper: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			clearTimeout(timeoutId);
		}

		// The helper is run as code, so a tampered (or CDN-swapped) copy is refused before it executes.
		if ((await sha256Hex(bindingsSource)) !== WOFF2_BINDING_SHA256) {
			throw new Error("The Woff2 helper failed its integrity check; refusing to execute it.");
		}

		const bindingsScript = `${bindingsSource}; return Module`;
		this.woff2Decompressor = new Function(bindingsScript)();
		await new Promise(resolve => {
			this.woff2Decompressor!.onRuntimeInitialized = resolve;
		});
	}

	public unload(asset: FontFace | null): void {
		if (!asset) {
			return;
		}

		document.fonts.delete(asset);
	}
}
