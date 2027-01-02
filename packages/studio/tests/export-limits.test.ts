/**
 * 139-A05 — the host sends `render({ fps, bitrate })` and the project brings
 * `output.size`. None of the three was checked: `fps = 0` gave zero frames and
 * `1 / 0` per frame, and a huge frame rate or size froze the tab before the
 * abort check inside the loop could ever run.
 */

import { assertRenderLimits } from "@core/export/render-limits";
import { ExportError } from "@core/export/export-utils";

describe("render limits (139-A05)", () => {
	it("accepts the values the editor itself offers", () => {
		expect(() => assertRenderLimits(24, { width: 1080, height: 1920 })).not.toThrow();
		expect(() => assertRenderLimits(30, { width: 1920, height: 1080 })).not.toThrow();
		expect(() => assertRenderLimits(60, { width: 4096, height: 2160 }, 1_000_000)).not.toThrow();
		expect(() => assertRenderLimits(30, { width: 1920, height: 1080 }, 50_000_000)).not.toThrow();
	});

	it.each([0, -30, Number.NaN, Number.POSITIVE_INFINITY, 23.5, 24.5, 61, 12_000])("refuses fps %s", fps => {
		expect(() => assertRenderLimits(fps, { width: 1920, height: 1080 })).toThrow(ExportError);
	});

	it.each([
		["width", { width: 0, height: 1080 }],
		["width", { width: -1920, height: 1080 }],
		["height", { width: 1920, height: Number.NaN }],
		["width", { width: 8192, height: 1080 }],
		["height", { width: 1920, height: 10_000 }]
	])("refuses an output size with a bad %s", (_side, size) => {
		expect(() => assertRenderLimits(30, size)).toThrow(ExportError);
	});

	it.each([0, 999_999, 50_000_001, 4_500_000.5])("refuses bitrate %s", bitrate => {
		expect(() => assertRenderLimits(30, { width: 1920, height: 1080 }, bitrate)).toThrow(ExportError);
	});
});