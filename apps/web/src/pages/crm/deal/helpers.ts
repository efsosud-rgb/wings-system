import {
  WHATSAPP_OPT_IN_MISSING_TEXT,
  whatsappOptInMissing,
  type Lead,
  type LeadTask,
} from '@wings/shared';
import { ApiError } from '../../../api/client.js';
import type { LoadedLead } from '../../../api/leads.js';

export type Tab = 'note' | 'task' | 'call' | 'meeting' | 'email' | 'whatsapp' | 'meet';

export const errorText = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

/** A prospecting lead without the WhatsApp opt-in on record: why the card offers no WhatsApp (the API refuses it too). */
export const noWhatsAppOf = (lead: Lead): string | null =>
  whatsappOptInMissing({
    source: lead.origin.source,
    legalBasis: lead.consent.legalBasis,
    consentSource: lead.consent.source,
  })
    ? WHATSAPP_OPT_IN_MISSING_TEXT
    : null;

/** The open first-contact task: the deal is "new" until someone does it. */
export const firstContactOf = (data: LoadedLead): LeadTask | undefined =>
  data.tasks.find((task) => task.kind === 'first_contact' && !task.doneAt);

/** The time of day a deadline falls on, "14:35"; with the day when it is not today. */
export function deadlineLabel(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString()
    ? time
    : `${at.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${time}`;
}
