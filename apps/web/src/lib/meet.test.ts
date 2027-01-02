import { afterEach, describe, expect, it, vi } from 'vitest';
import { openMeetBeside } from './meet.js';

/**
 * The meeting link is typed by one person and clicked by another (a seller and
 * a manager, say). Only a plain https address may reach window.open.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe('openMeetBeside', () => {
  it('opens an https Meet link in the side window, with noopener and noreferrer', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    openMeetBeside('https://meet.google.com/abc-defg-hij');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(
      'https://meet.google.com/abc-defg-hij',
      'wings-meet',
      expect.stringContaining('noopener,noreferrer'),
    );
  });

  it('opens a Zoom or Teams link, which the CRM also accepts', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    openMeetBeside('https://us02web.zoom.us/j/123');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('refuses javascript:, http: and anything that is not an address', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    for (const url of [
      'javascript:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'http://meet.google.com/abc-defg-hij',
      'meet.google.com/abc-defg-hij',
      '',
    ]) {
      openMeetBeside(url);
    }
    expect(open).not.toHaveBeenCalled();
  });
});
