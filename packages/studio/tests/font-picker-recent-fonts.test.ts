/**
 * 150-A04 — `ss-recent-fonts` is read from localStorage and used as a list.
 * An object, a number or a mixed array makes every later `filter` throw and
 * the font picker stops opening until the person clears the site's storage.
 */

import { FontPicker } from "@core/ui/font-picker";

const KEY = "ss-recent-fonts";

type Loadable = { recentFonts: string[]; loadRecentFonts(): void };

/** Only the parse path is under test; the constructor builds the whole picker. */
function loadFromStorage(stored: string): string[] {
	localStorage.setItem(KEY, stored);
	const fake = { recentFonts: [] as string[] } as Loadable;
	(FontPicker.prototype as unknown as { loadRecentFonts(this: Loadable): void }).loadRecentFonts.call(fake);
	return fake.recentFonts;
}

describe("FontPicker recent fonts (150-A04)", () => {
	beforeEach(() => localStorage.clear());
	afterEach(() => localStorage.clear());

	it.each([
		["an object", '{"0":"Inter","length":1}'],
		["a number", "42"],
		["a plain string", '"Inter"'],
		["null", "null"]
	])("discards %s and keeps an empty list", (_label, stored) => {
		expect(loadFromStorage(stored)).toEqual([]);
	});

	it("keeps only the strings of a mixed array", () => {
		expect(loadFromStorage('["Inter",42,null,{"name":"Roboto"},"Roboto"]')).toEqual(["Inter", "Roboto"]);
	});

	it("caps an oversized stored list and rewrites the key", () => {
		const many = Array.from({ length: 20 }, (_, i) => `Font ${i}`);
		expect(loadFromStorage(JSON.stringify(many))).toHaveLength(6);
		expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toHaveLength(6);
	});
});