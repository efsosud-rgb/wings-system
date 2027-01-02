/**
 * 137-A06 — the new clip length enters the document as it came. A zero,
 * negative, non-numeric or unbounded length reaches the duration sum and the
 * render request; the command must refuse it before touching the document.
 */

import { ResizeClipCommand } from "@core/commands/resize-clip-command";
import type { CommandContext } from "@core/commands/types";
import { sec } from "@core/timing/types";

/** Only the parts the refusal path may touch; anything else is a test failure. */
function contextWithDocument(updateClip: Mock): CommandContext {
	return { getDocument: () => ({ updateClip }) } as unknown as CommandContext;
}

describe("ResizeClipCommand length guard (137-A06)", () => {
	const refused = [0, -3, Number.NaN, Number.POSITIVE_INFINITY, 0.05, 86_401] as const;

	it.each(refused)("refuses length %s before writing the document", length => {
		const updateClip = vi.fn();
		const command = new ResizeClipCommand(0, 0, sec(length));

		const result = command.execute(contextWithDocument(updateClip));

		expect(result.status).toBe("noop");
		expect(result.message).toContain("outside");
		expect(updateClip).not.toHaveBeenCalled();
	});

	it("accepts a length at the lower bound", () => {
		const updateClip = vi.fn();
		const context = {
			getDocument: () => ({ updateClip }),
			getDocumentTrack: () => ({ clips: [{ length: 5 }] }),
			getClipAt: () => ({ clipId: undefined }),
			resolve: () => ({}),
			updateDuration: vi.fn(),
			getDocumentClip: () => ({ length: 0.1 }),
			emitEvent: vi.fn(),
			propagateTimingChanges: vi.fn()
		} as unknown as CommandContext;

		const result = new ResizeClipCommand(0, 0, sec(0.1)).execute(context);

		expect(result.status).toBe("success");
		expect(updateClip).toHaveBeenCalledWith(0, 0, { length: 0.1 });
	});
});