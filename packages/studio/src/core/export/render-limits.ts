/**
 * What a render may ask for (139-A05). The host calls `render({ fps, bitrate })`
 * and the project brings `output.size`; none of the three was checked, so
 * `fps = 0` gave zero frames and `1 / 0` per frame, and a huge frame rate or
 * size froze the tab before the abort check inside the loop could run.
 *
 * `fps` and `bitrate` are the ranges the server render request already
 * enforces (`studioRenderRequestSchema`); the size cap is what a browser
 * canvas and encoder can take.
 * @internal
 */

import { ExportError } from "./export-utils";

export const RENDER_FPS_MIN = 24;
export const RENDER_FPS_MAX = 60;
export const RENDER_SIZE_MIN = 16;
export const RENDER_SIZE_MAX = 4096;
export const RENDER_BITRATE_MIN = 1_000_000;
export const RENDER_BITRATE_MAX = 50_000_000;

/** Refuse a render request outside those limits before a canvas or a frame loop exists. */
export function assertRenderLimits(
	fps: number,
	size: { width: number; height: number },
	bitrate?: number
): void {
	if (!Number.isInteger(fps) || fps < RENDER_FPS_MIN || fps > RENDER_FPS_MAX) {
		throw new ExportError(
			`The frame rate must be a whole number from ${RENDER_FPS_MIN} to ${RENDER_FPS_MAX} (got ${String(fps)}).`,
			"config"
		);
	}
	for (const [side, value] of [
		["width", size.width],
		["height", size.height]
	] as const) {
		if (!Number.isInteger(value) || value < RENDER_SIZE_MIN || value > RENDER_SIZE_MAX) {
			throw new ExportError(
				`The output ${side} must be a whole number from ${RENDER_SIZE_MIN} to ${RENDER_SIZE_MAX} (got ${String(value)}).`,
				"config"
			);
		}
	}
	if (bitrate !== undefined && (!Number.isInteger(bitrate) || bitrate < RENDER_BITRATE_MIN || bitrate > RENDER_BITRATE_MAX)) {
		throw new ExportError(
			`The video bitrate must be a whole number from ${RENDER_BITRATE_MIN} to ${RENDER_BITRATE_MAX} (got ${String(bitrate)}).`,
			"config"
		);
	}
}