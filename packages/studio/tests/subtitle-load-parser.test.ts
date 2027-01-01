/**
 * 131-A02 — a subtitle address comes from the project file. The caption player
 * got the address rule; this pixi loader fetched the same address with no
 * rule at all, so an imported project could still read an intranet host.
 */

vi.mock("pixi.js", () => ({
	ExtensionType: { LoadParser: "loadParser" },
	LoaderParserPriority: { Normal: 1 }
}));

import { SubtitleLoadParser } from "@core/loaders/subtitle-load-parser";

describe("SubtitleLoadParser address rule (131-A02)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it.each(["http://10.0.0.5/a.srt", "http://169.254.169.254/a.srt", "file:///a.srt"])(
		"returns null for %s without a request",
		async url => {
			const fetchMock = vi.fn();
			vi.stubGlobal("fetch", fetchMock);

			await expect(new SubtitleLoadParser().load(url)).resolves.toBeNull();
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it("still reads a public https subtitle", async () => {
		const fetchMock = vi.fn(async () => ({ ok: true, text: async () => "1\n00:00:00,000 --> 00:00:01,000\nOi\n" }));
		vi.stubGlobal("fetch", fetchMock);

		const asset = await new SubtitleLoadParser().load("https://cdn.test/a.srt");

		expect(fetchMock).toHaveBeenCalledWith("https://cdn.test/a.srt");
		expect(asset?.cues).toHaveLength(1);
	});
});