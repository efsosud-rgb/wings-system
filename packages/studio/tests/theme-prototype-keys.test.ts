/**
 * 148-A05 — a theme may come from a project's JSON. The resolver copied it
 * key by key with no prototype guard, so `__proto__`/`constructor` changed the
 * resolved theme's prototype and colours came from the wrong place. It now
 * applies the same block as the shared deepMerge.
 */

import { TimelineThemeResolver } from "@core/theme/theme.resolver";

function resolve(payload: string): Record<string, unknown> {
	return TimelineThemeResolver.resolveTheme({ theme: JSON.parse(payload) } as never);
}

describe("TimelineThemeResolver prototype keys (148-A05)", () => {
	afterEach(() => {
		delete (Object.prototype as Record<string, unknown>)["inheritedColor"];
		delete (Object.prototype as Record<string, unknown>)["polluted"];
	});

	it("ignores a top-level __proto__ and keeps the default prototype", () => {
		const resolved = resolve('{"__proto__":{"polluted":"yes"}}');

		expect(Object.getPrototypeOf(resolved)).toBe(Object.prototype);
		expect((resolved as Record<string, unknown>)["polluted"]).toBeUndefined();
		expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
	});

	it("ignores a constructor key instead of overwriting the resolved theme's", () => {
		const resolved = resolve('{"constructor":{"polluted":"yes"}}');
		const own = resolved["constructor"] as unknown as { polluted?: unknown };

		expect(own).not.toBeUndefined();
		expect((own as Record<string, unknown>)["polluted"]).toBeUndefined();
	});

	it("ignores a __proto__ nested inside a section", () => {
		const resolved = resolve('{"timeline":{"background":"#111111","__proto__":{"inheritedColor":"#ff0000"}}}');
		const timeline = resolved["timeline"] as Record<string, unknown>;

		expect(Object.getPrototypeOf(timeline)).toBe(Object.prototype);
		expect(timeline["inheritedColor"]).toBeUndefined();
		// The valid key still lands.
		expect(timeline["background"]).toBe(0x111111);
	});
});
