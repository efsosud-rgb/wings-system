/**
 * 139-A04 — a clip's `src` during export is the pre-signed Drive link, which
 * by itself opens the file for up to an hour. The decode error and the audio
 * warning must name the host and the file, never the full link.
 */

vi.mock("mediabunny", () => ({
	Input: vi.fn(),
	UrlSource: vi.fn(),
	MP4: {},
	WEBM: {},
	CanvasSink: vi.fn(),
	AudioBufferSource: vi.fn()
}));

import { VideoFrameProcessor } from "@core/export/video-frame-processor";
import { AudioProcessor } from "@core/export/audio-processor";

const SIGNED = "https://bucket.example.com/drive/2026-09/entrevista.mp4?X-Amz-Signature=secret";

function videoPlayer(src: string): Record<string, unknown> {
	return {
		constructor: { name: "VideoPlayer" },
		clipConfiguration: { asset: { src, type: "video" } },
		texture: undefined,
		getStart: () => 0
	};
}

describe("VideoFrameProcessor decode error (139-A04)", () => {
	it("names the file, not the signed address, when it cannot decode", async () => {
		const { Input } = await import("mediabunny");
		(Input as unknown as Mock).mockImplementation(() => ({
			getPrimaryVideoTrack: async () => ({ canDecode: async () => false })
		}));

		const processor = new VideoFrameProcessor();
		const error = await processor
			.initialize([videoPlayer(SIGNED)])
			.then(() => null)
			.catch((caught: Error) => caught);

		expect(error).toBeInstanceOf(Error);
		expect(error!.message).toContain("bucket.example.com/entrevista.mp4");
		expect(error!.message).not.toContain("X-Amz-Signature");
	});
});

describe("AudioProcessor missing-audio warning (139-A04)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("warns with host and file only, never the token", async () => {
		// A CORS/network refusal makes the decode fail and warn.
		vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network refused"); }));
		const warn = vi.spyOn(console, "warn").mockImplementation();
		const ctx = { decodeAudioData: vi.fn(), createBufferSource: vi.fn() };
		await (new AudioProcessor() as unknown as {
			decode(src: string, ctx: unknown, cache: Map<string, unknown>): Promise<unknown>;
		}).decode(SIGNED, ctx, new Map());

		const line = warn.mock.calls.map(args => args.join(" ")).join("\n");
		expect(warn).toHaveBeenCalled();
		expect(line).toContain("bucket.example.com/entrevista.mp4");
		expect(line).not.toContain("X-Amz-Signature");
	});
});
