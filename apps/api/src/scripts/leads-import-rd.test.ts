import { describe, expect, it } from 'vitest';
import { batchIdOf } from './leads-import-rd.js';

/**
 * The undo of an applied RD import takes back every lead whose batch id is the
 * given one. Two runs that start in the same minute must not share it.
 */

describe('the lote id of an applied RD import', () => {
  it('carries the second and a random suffix, and two runs never collide', () => {
    const a = batchIdOf(new Date('2026-09-30T21:00:05.000Z'));
    const b = batchIdOf(new Date('2026-09-30T21:00:05.900Z'));
    expect(a).toMatch(/^rd-crm-20260930T210005Z-[0-9a-f]{6}$/);
    expect(b).toMatch(/^rd-crm-20260930T210005Z-[0-9a-f]{6}$/);
    expect(a).not.toBe(b);
  });

  it('keeps the format the undo command accepts', () => {
    expect(batchIdOf(new Date('2026-09-30T21:00:05.000Z'))).toMatch(/^rd-crm-[0-9A-Za-z-]+$/);
  });

  it('still distinguishes runs a minute apart', () => {
    const first = batchIdOf(new Date('2026-09-30T21:00:59.000Z'));
    const next = batchIdOf(new Date('2026-09-30T21:01:00.000Z'));
    expect(first.slice(0, 22)).not.toBe(next.slice(0, 22));
  });
});
