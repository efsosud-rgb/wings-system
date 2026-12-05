/**
 * Z-API (WhatsApp) client.
 *
 * Used to alert people that a decision is waiting. WhatsApp **notifies**; it
 * never decides: approving still happens inside Wings System behind a login,
 * because a WhatsApp sender cannot be authenticated well enough to move money.
 */

import { normalizeBrazilianPhone } from '@wings/shared';

export interface ZapiConfig {
  instanceId: string;
  instanceToken: string;
  clientToken: string;
  /** Override for tests; defaults to Z-API's public gateway. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class ZapiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ZapiError';
    this.status = status;
  }
}

export { normalizeBrazilianPhone } from '@wings/shared';

export class ZapiClient {
  private readonly config: Required<Omit<ZapiConfig, 'fetchImpl'>> & { fetchImpl: typeof fetch };

  constructor(config: ZapiConfig) {
    if (!config.instanceId || !config.instanceToken || !config.clientToken) {
      throw new Error('Z-API requires instanceId, instanceToken and clientToken');
    }
    this.config = {
      instanceId: config.instanceId,
      instanceToken: config.instanceToken,
      clientToken: config.clientToken,
      baseUrl: config.baseUrl ?? 'https://api.z-api.io',
      timeoutMs: config.timeoutMs ?? 15_000,
      fetchImpl: config.fetchImpl ?? fetch,
    };
  }

  async sendText(phone: string, message: string): Promise<{ messageId?: string }> {
    const normalized = normalizeBrazilianPhone(phone);
    // Never the number itself: approvals store this message and the CLI prints it.
    if (!normalized) throw new Error('invalid_phone');

    // Instance id and token sit in the path — Z-API's design, not ours — so the
    // URL itself is a secret and must never be logged.
    const url = `${this.config.baseUrl}/instances/${this.config.instanceId}/token/${this.config.instanceToken}/send-text`;

    const response = await this.config.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Client-Token': this.config.clientToken,
      },
      body: JSON.stringify({ phone: normalized, message }),
      signal: AbortSignal.timeout(this.config.timeoutMs),
    });

    const text = await response.text();
    if (!response.ok) {
      // The body may echo the request; keep it short and free of the URL.
      throw new ZapiError(response.status, `Z-API rejected the message (${response.status})`);
    }

    try {
      const body = JSON.parse(text) as { messageId?: string; zaapId?: string };
      return { messageId: body.messageId ?? body.zaapId };
    } catch {
      return {};
    }
  }
}
