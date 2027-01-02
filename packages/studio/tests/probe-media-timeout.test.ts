/**
 * 148-A03 (alta) — `probeMediaDuration` used to settle only on
 * `loadedmetadata` or `error`. A source that accepts the connection and never
 * answers fired neither, so `resolveAllTiming` waited forever and the whole
 * project's timing stopped. It now has a deadline and cleans up the element.
 */

import { probeMediaDuration, PROBE_MEDIA_TIMEOUT_MS } from "@core/timing/resolver";

/** A <video> that never loads its metadata, and records how it was torn down. */
function silentVideo(): { element: Record<string, unknown>; load: Mock } {
	const load = vi.fn();
	const element: Record<string, unknown> = {
		preload: "",
		crossOrigin: "",
		src: "",
		duration: NaN,
		onloadedmetadata: null,
		onerror: null,
		removeAttribute: vi.fn(),
		load
	};
	return { element, load };
}

describe("probeMediaDuration deadline (148-A03, alta)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("resolves null instead of hanging when the source never answers", async () => {
		vi.useFakeTimers();
		const { element, load } = silentVideo();
		vi.spyOn(document, "createElement").mockReturnValue(element as unknown as HTMLElement);

		const pending = probeMediaDuration("https://cdn.test/never.mp4");
		const assertion = expect(pending).resolves.toBeNull();

		// Right before the deadline it is still pending (proves the timer drives it).
		await vi.advanceTimersByTimeAsync(PROBE_MEDIA_TIMEOUT_MS - 1);
		await vi.advanceTimersByTimeAsync(1);

		await assertion;
		expect(element["removeAttribute"]).toHaveBeenCalledWith("src");
		expect(load).toHaveBeenCalled();
	});

	it("keeps the metadata duration when it arrives before the deadline", async () => {
		vi.useFakeTimers();
		const { element } = silentVideo();
		vi.spyOn(document, "createElement").mockReturnValue(element as unknown as HTMLElement);

		const pending = probeMediaDuration("https://cdn.test/ok.mp4");
		element["duration"] = 84.16;
		(element["onloadedmetadata"] as () => void)();

		await expect(pending).resolves.toBe(84.16);
	});
});
