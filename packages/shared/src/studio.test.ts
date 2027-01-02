import { describe, expect, it } from 'vitest';
import { parseWingsDriveRef, segmentsToSrt, wingsDriveRef } from './studio.js';

describe('segmentsToSrt', () => {
  it('numbers the cues, writes HH:MM:SS,mmm and skips empty text', () => {
    const srt = segmentsToSrt([
      { start: 0, end: 1.5, text: ' Olá ' },
      { start: 1.5, end: 3, text: '   ' },
      { start: 3661.25, end: 3662, text: 'Fim' },
    ]);
    expect(srt).toBe(
      '1\n00:00:00,000 --> 00:00:01,500\nOlá\n\n2\n01:01:01,250 --> 01:01:02,000\nFim\n',
    );
  });

  it('rounds the milliseconds into the next second, never writing ,1000', () => {
    const srt = segmentsToSrt([{ start: 59.9996, end: 61.0004, text: 'x' }]);
    expect(srt).toContain('00:01:00,000 --> 00:01:01,000');
    expect(srt).not.toContain(',1000');
  });

  it('rolls a rounded time into the next hour too', () => {
    const srt = segmentsToSrt([{ start: 3599.9996, end: 3601, text: 'x' }]);
    expect(srt).toContain('01:00:00,000 --> 01:00:01,000');
  });

  it('never lets a cue end before it started', () => {
    const srt = segmentsToSrt([{ start: 2, end: 1.9, text: 'x' }]);
    expect(srt).toContain('00:00:02,000 --> 00:00:02,500');
  });
});

describe('wings-drive references', () => {
  it('round-trips a file id and refuses anything else', () => {
    const id = '5b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3';
    expect(parseWingsDriveRef(wingsDriveRef(id))).toBe(id);
    expect(parseWingsDriveRef('https://example.com/a.mp4')).toBeNull();
    expect(parseWingsDriveRef('wings-drive://not-an-id')).toBeNull();
  });
});
