import type { Clip, Track } from "@schemas";

/**
 * Thrown by mutation methods (addClip, addTrack, addFont, setFonts) when a
 * referenced asset/font URL fails preflight.
 */
export class InvalidAssetUrlError extends Error {
	readonly code = "INVALID_ASSET_URL" as const;
	readonly url: string;
	readonly status: number | undefined;
	readonly reason: string;

	constructor(url: string, status: number | undefined, reason: string) {
		super(`Asset URL ${url} failed validation: ${reason}`);
		this.name = "InvalidAssetUrlError";
		this.url = url;
		this.status = status;
		this.reason = reason;
	}
}

/**
 * Whether `hostname` names a loopback, private, link-local or otherwise
 * internal host. A media asset never lives there, and a project from a third
 * party must not make the editor probe the network of whoever opens it.
 */
function isPrivateHost(hostname: string): boolean {
	// A trailing dot is a valid FQDN root (`localhost.`), and the WHATWG parser
	// keeps it in `hostname`; the browser still resolves it to the same host.
	const host = hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.+$/, "");

	if (host === "localhost" || host.endsWith(".localhost")) return true;

	// A single-label name has no public TLD: it is an internal host.
	if (!host.includes(".") && !host.includes(":")) return true;

	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (v4) {
		const a = Number(v4[1]);
		const b = Number(v4[2]);
		return (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 169 && b === 254) ||
			(a === 100 && b >= 64 && b <= 127) ||
			a >= 224
		);
	}

	if (host.includes(":")) {
		if (host === "::1" || host === "::") return true;
		if (/^f[cd][0-9a-f]{2}:/.test(host)) return true; // fc00::/7 unique local
		if (/^fe[89ab][0-9a-f]:/.test(host)) return true; // fe80::/10 link local
		if (host.startsWith("::ffff:")) {
			const rest = host.slice("::ffff:".length);
			if (rest.includes(".")) return isPrivateHost(rest);
			// WHATWG URL normalises an IPv4-mapped address to two hex groups.
			const mapped = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
			if (mapped) {
				const hi = parseInt(mapped[1], 16);
				const lo = parseInt(mapped[2], 16);
				return isPrivateHost(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
			}
		}
		return false;
	}

	return /\.(internal|local|lan|home|corp|intranet)$/.test(host);
}

/**
 * Parse a URL the way the browser loader will. A regex on the raw text is not
 * enough: the WHATWG parser trims leading whitespace, turns `http:/host`,
 * `http:host` and `http:\\host` into `http://host`, and keeps a protocol-relative
 * `//host` in the host when resolved against a base. So parse first, then decide.
 * Returns null only when not even a base makes the value a URL.
 */
function parseAssetUrl(value: string): URL | null {
	try {
		return new URL(value);
	} catch {
		try {
			return new URL(value, "https://relative.invalid/");
		} catch {
			return null;
		}
	}
}

function isHttpUrl(parsed: URL | null): parsed is URL {
	return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:");
}

/**
 * Refuse an http(s) asset URL that points at a loopback, private or internal
 * host. The preflight runs in the browser of whoever opens the project, so a
 * URL from a third party could otherwise probe that person's network.
 * Non-http(s) schemes (`wings-drive://`, `alias://`, `data:`) are not checked.
 */
export function assertSafeAssetUrl(url: string): void {
	const parsed = parseAssetUrl(url);
	if (!parsed) {
		// Only a string that claims http(s) but cannot be parsed is suspicious.
		if (/^\s*https?:/i.test(url)) {
			throw new InvalidAssetUrlError(url, undefined, "malformed URL");
		}
		return;
	}
	if (!isHttpUrl(parsed)) return;

	if (isPrivateHost(parsed.hostname)) {
		throw new InvalidAssetUrlError(url, undefined, "private or local host");
	}
}

// ─── Extraction (schema-aware walkers) ───────────────────────────────────────

function pushIfHttp(urls: string[], seen: Set<string>, value: unknown): void {
	if (typeof value !== "string") return;
	if (!isHttpUrl(parseAssetUrl(value))) return;
	if (seen.has(value)) return;
	seen.add(value);
	urls.push(value);
}

function walkClipUrls(clip: Partial<Clip> | undefined, urls: string[], seen: Set<string>): void {
	if (!clip || typeof clip !== "object") return;
	const { asset } = clip as { asset?: { src?: unknown } };
	if (asset) pushIfHttp(urls, seen, asset.src);
}

export function extractClipUrls(clip: Partial<Clip>): string[] {
	const urls: string[] = [];
	const seen = new Set<string>();
	walkClipUrls(clip, urls, seen);
	return urls;
}

export function extractTrackUrls(track: Partial<Track>): string[] {
	const urls: string[] = [];
	const seen = new Set<string>();
	const { clips } = track as { clips?: Partial<Clip>[] };
	if (Array.isArray(clips)) {
		for (const clip of clips) walkClipUrls(clip, urls, seen);
	}
	return urls;
}
