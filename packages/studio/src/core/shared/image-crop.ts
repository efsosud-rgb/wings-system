/**
 * An image crop comes from the project as a fraction of each side (130-A06).
 * Two opposite sides that add up to one or more used to give a negative frame
 * size, which pixi's Texture cannot draw and which broke the whole scene; the
 * frame is computed here so the caller can fall back to the whole image.
 * @internal
 */

/** A normalised crop, in pixels. */
export interface CropFrame {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * The pixel frame a project's crop describes, or `null` when the sides do not
 * describe a real rectangle. Each side is relative to the image and must sit
 * in 0..1, and the two opposite sides together must leave something. An
 * unresolved merge-field string lands here as NaN, which also falls back.
 */
export function cropFrameFor(
	crop: { left?: unknown; right?: unknown; top?: unknown; bottom?: unknown },
	originalWidth: number,
	originalHeight: number
): CropFrame | null {
	const sides = [crop.left ?? 0, crop.right ?? 0, crop.top ?? 0, crop.bottom ?? 0].map(Number);
	if (sides.some(side => !Number.isFinite(side) || side < 0 || side > 1)) return null;
	const [left = 0, right = 0, top = 0, bottom = 0] = sides;
	if (left + right >= 1 || top + bottom >= 1) return null;

	const x = Math.floor(left * originalWidth);
	const y = Math.floor(top * originalHeight);
	const width = originalWidth - x - Math.floor(right * originalWidth);
	const height = originalHeight - y - Math.floor(bottom * originalHeight);
	if (width <= 0 || height <= 0) return null;
	return { x, y, width, height };
}