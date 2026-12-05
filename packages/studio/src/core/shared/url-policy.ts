/**
 * One rule for every address that comes from a document, a project or the
 * user (131-A02, 131-A03, 146-A02, 151-A02): only https, and only on a host
 * that is reachable from the public internet. Anything else is refused with a
 * short reason the screen can show.
 *
 * The exception is loopback: the local storage in development serves media
 * over http://localhost (or 127.0.0.1), so that one host is allowed on http.
 * Image sources may also be blob: URLs, which the editor creates itself.
 * @internal
 */

export type UrlPurpose = "media" | "image" | "font" | "subtitle" | "asset";

export interface UrlPolicyResult {
	allowed: boolean;
	/** Short, user-facing reason when `allowed` is false. */
	reason?: string;
}

const BLOCKED_HOSTNAMES = new Set(["metadata.google.internal", "metadata", "instance-data"]);

/** IPv4 literals in the private, loopback, link-local and own-network ranges. */
function isPrivateIpv4(host: string): boolean {
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!match) return false;
	const octets = match.slice(1).map(Number);
	if (octets.some(octet => octet > 255)) return true;
	const [a, b] = octets as [number, number, number, number];
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	if (a >= 224) return true;
	return false;
}

function isLoopbackHost(hostname: string): boolean {
	return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/** Private, loopback and link-local IPv6 covers the same ground as IPv4 (brackets stripped). */
function isPrivateIpv6(host: string): boolean {
	const lower = host.toLowerCase();
	if (lower === "::1" || lower === "::") return true;
	if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
	if (lower.startsWith("fe80")) return true;
	return false;
}

function isPrivateHostname(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (BLOCKED_HOSTNAMES.has(host)) return true;
	if (isPrivateIpv4(host) || isPrivateIpv6(host)) return true;
	// A bare internal name (no dot) is an intranet host, not a public one.
	if (!host.includes(".") && !isLoopbackHost(hostname)) return true;
	return false;
}

export function checkUrlAllowed(raw: string, purpose: UrlPurpose = "media"): UrlPolicyResult {
	const value = raw.trim();
	if (!value) return { allowed: false, reason: "Empty address." };

	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return { allowed: false, reason: "Invalid address." };
	}

	if (url.protocol === "blob:" && (purpose === "image" || purpose === "asset")) {
		return { allowed: true };
	}

	const loopback = isLoopbackHost(url.hostname);
	if (url.protocol === "https:") {
		if (isPrivateHostname(url.hostname)) {
			return { allowed: false, reason: "That address is not on the public internet." };
		}
		return { allowed: true };
	}
	if (url.protocol === "http:") {
		// Development storage is served from the same machine over plain http.
		// A generation input is fetched by the server, so it never takes this shortcut.
		if (loopback && purpose !== "asset") return { allowed: true };
		return { allowed: false, reason: "Only https addresses are accepted." };
	}
	return { allowed: false, reason: `Only https addresses are accepted, not ${url.protocol.replace(":", "")}.` };
}

export function isUrlAllowed(raw: string, purpose: UrlPurpose = "media"): boolean {
	return checkUrlAllowed(raw, purpose).allowed;
}

/**
 * An address safe to put in a message, a log or a report (139-A04, 156-A02):
 * host and file name only. A cloud file is served over a pre-signed link, so
 * the query string is a token; userinfo, the port and the path around the file
 * name never leave the editor either.
 */
export function redactUrl(raw: string): string {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return "(endereço inválido)";
	}
	const filename = url.pathname.split("/").filter(Boolean).pop();
	return filename ? `${url.hostname}/${filename}` : url.hostname;
}
