import { describe, expect, it } from 'vitest';
import { ZapiClient } from './zapi.js';

/**
 * The error a bad number produces is stored in `notification_error` and
 * printed by the CLI, so it must not carry the number: only "invalid_phone".
 */

function client(fetchImpl: typeof fetch = (() => Promise.reject(new Error('no call'))) as never) {
  return new ZapiClient({
    instanceId: 'INSTANCE',
    instanceToken: 'TOKEN',
    clientToken: 'CLIENT',
    fetchImpl,
  });
}

const INVALID = '(21) 3333';

describe('an invalid phone number', () => {
  it('throws invalid_phone without the number in the message', async () => {
    const error = await client()
      .sendText(INVALID, 'oi')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toBe('Error: invalid_phone');
    expect(String(error)).not.toContain('3333');
  });

  it('never calls Z-API for a number it cannot normalise', async () => {
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    await expect(client(fetchImpl).sendText(INVALID, 'oi')).rejects.toThrow('invalid_phone');
    expect(called).toBe(0);
  });
});
