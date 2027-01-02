/**
 * 130-A06 — an image crop comes from the project as fractions of each side.
 * Two opposite sides that add up to one or more gave a negative frame size,
 * which broke the whole scene through pixi's Texture. The sides are now
 * checked and an impossible crop falls back to the whole image.
 */

import { cropFrameFor } from "@core/shared/image-crop";

describe("cropFrameFor (130-A06)", () => {
	it("maps a normalised crop to pixels", () => {
		expect(cropFrameFor({ left: 0.1, right: 0.2, top: 0.25, bottom: 0.05 }, 1000, 800)).toEqual({
			x: 100,
			y: 200,
			width: 700,
			height: 560
		});
	});

	it("returns the whole frame when there is no crop", () => {
		expect(cropFrameFor({}, 1000, 800)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
	});

	it.each([
		["left and right add to one", { left: 0.5, right: 0.5 }],
		["left and right pass one", { left: 0.6, right: 0.6 }],
		["top and bottom pass one", { top: 0.7, bottom: 0.7 }],
		["a negative side", { left: -0.1 }],
		["a side above one", { right: 1.2 }],
		["a non-numeric side", { left: "{{ CROP }}" as unknown as number }],
		["an infinite side", { top: Number.POSITIVE_INFINITY }]
	])("falls back to the whole image when %s", (_label, crop) => {
		expect(cropFrameFor(crop, 1000, 800)).toBeNull();
	});
});