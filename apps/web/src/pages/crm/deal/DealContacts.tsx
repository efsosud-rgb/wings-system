import { useId, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useLinkContact, useUnlinkContact } from '../../../api/crm.js';
import type { LoadedLead } from '../../../api/leads.js';
import { Icon } from '../../../components/Icon.js';
import { CallPanel } from '../CallPanel.js';
import { CopyButton } from '../CopyButton.js';
import { formatPhone, waMeUrl } from '../format.js';
import { LeadContactEditor } from '../LeadContactEditor.js';
import { errorText, noWhatsAppOf } from './helpers.js';

/**
 * A phone and an e-mail with their copy buttons, the call panel, the
 * WhatsApp conversation and the seller's own WhatsApp (wa.me). The number is
 * text, never a tel: link.
 */
function Reach({
  phone,
  email,
  leadId,
  name,
  canWrite,
  noWhatsApp,
}: {
  phone: string | null;
  email: string | null;
  leadId: string;
  name: string | null;
  canWrite: boolean;
  /** Why WhatsApp is off for this lead (no opt-in); null when it is not. */
  noWhatsApp: string | null;
}) {
  const [calling, setCalling] = useState(false);
  const reasonId = useId();
  return (
    <div className="crm-reach">
      {phone && (
        <span>
          <span>{formatPhone(phone)}</span>
          <CopyButton value={`+${phone}`} label="Copiar telefone" />
          <button
            type="button"
            className="crm-btn is-small is-quiet"
            title="Ligar"
            aria-label="Ligar"
            onClick={() => setCalling(true)}
          >
            <Icon name="phone" size={13} />
          </button>
          {noWhatsApp ? (
            <>
              {/* aria-disabled, not disabled: still focusable, the reason read out and shown below. */}
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                aria-disabled="true"
                aria-describedby={reasonId}
                title={noWhatsApp}
                aria-label="Conversa do WhatsApp (sem aceite)"
              >
                <Icon name="message" size={13} />
              </button>
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                aria-disabled="true"
                aria-describedby={reasonId}
                title={noWhatsApp}
                aria-label="Abrir no WhatsApp do vendedor (sem aceite)"
              >
                <Icon name="external" size={13} />
              </button>
            </>
          ) : (
            <>
              <Link
                className="crm-btn is-small is-quiet"
                to={`/crm-vendas/negociacoes/${leadId}/whatsapp`}
                title="Abrir a conversa do WhatsApp"
                aria-label="Conversa do WhatsApp"
              >
                <Icon name="message" size={13} />
              </Link>
              <a
                className="crm-btn is-small is-quiet"
                href={waMeUrl(phone)}
                target="_blank"
                rel="noopener noreferrer"
                title="Abrir no WhatsApp do vendedor"
                aria-label="Abrir no WhatsApp do vendedor"
              >
                <Icon name="external" size={13} />
              </a>
            </>
          )}
        </span>
      )}
      {phone && noWhatsApp && (
        <small id={reasonId} className="crm-sub">
          {noWhatsApp}
        </small>
      )}
      {email && (
        <span>
          <a href={`mailto:${email}`}>{email}</a>
          <CopyButton value={email} label="Copiar e-mail" />
        </span>
      )}
      {calling && (
        <CallPanel
          leadId={leadId}
          name={name}
          phone={phone}
          canWrite={canWrite}
          noWhatsApp={noWhatsApp}
          onClose={() => setCalling(false)}
        />
      )}
    </div>
  );
}

export function ContactPanel({
  data,
  canWrite,
  ref,
}: {
  data: LoadedLead;
  canWrite: boolean;
  ref: RefObject<{ add: () => void } | null>;
}) {
  const { lead } = data;
  const link = useLinkContact(lead.id);
  const unlink = useUnlinkContact(lead.id);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '', jobTitle: '' });
  const panel = useRef<HTMLElement>(null);
  useImperativeHandle(ref, () => ({
    add: () => {
      setAdding(true);
      panel.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
  }));
  return (
    <section className="crm-panel" ref={panel} aria-label="Contatos">
      <h2>
        Contatos
        {canWrite && !adding && (
          <button
            type="button"
            className="crm-btn is-small is-quiet"
            onClick={() => setAdding(true)}
          >
            + Adicionar contato
          </button>
        )}
      </h2>
      {canWrite && <LeadContactEditor lead={lead} />}
      {lead.contacts.length === 0 && (
        <div className="crm-stack" style={{ gap: 2 }}>
          <div className="crm-sub">A pessoa da negociação</div>
          <Reach
            phone={lead.phone}
            email={lead.email}
            leadId={lead.id}
            name={lead.name}
            canWrite={canWrite}
            noWhatsApp={noWhatsAppOf(lead)}
          />
        </div>
      )}
      {lead.contacts.map((contact) => (
        <div key={contact.id} className="crm-stack" style={{ gap: 2 }}>
          <div className="crm-tl-head">
            <b>
              <Link to={`/crm-vendas/contatos/${contact.id}`}>{contact.name ?? 'Sem nome'}</Link>
              {contact.primary ? ' · principal' : ''}
              {contact.jobTitle ? ` · ${contact.jobTitle}` : ''}
            </b>
            {canWrite && lead.contacts.length > 1 && (
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                onClick={() => unlink.mutate(contact.id)}
              >
                remover
              </button>
            )}
          </div>
          <Reach
            phone={contact.phone}
            email={contact.email}
            leadId={lead.id}
            name={contact.name}
            canWrite={canWrite}
            noWhatsApp={noWhatsAppOf(lead)}
          />
        </div>
      ))}
      {adding && (
        <form
          className="crm-record-form"
          onSubmit={(event) => {
            event.preventDefault();
            link.mutate(
              { contact: form },
              {
                onSuccess: () => {
                  setAdding(false);
                  setForm({ name: '', phone: '', email: '', jobTitle: '' });
                },
              },
            );
          }}
        >
          <input
            className="crm-input"
            placeholder="Nome"
            value={form.name}
            onChange={(e) => setForm((c) => ({ ...c, name: e.target.value }))}
            autoFocus
          />
          <div className="crm-row">
            <input
              className="crm-input"
              placeholder="Telefone"
              value={form.phone}
              onChange={(e) => setForm((c) => ({ ...c, phone: e.target.value }))}
            />
            <input
              className="crm-input"
              placeholder="E-mail"
              value={form.email}
              onChange={(e) => setForm((c) => ({ ...c, email: e.target.value }))}
            />
          </div>
          <input
            className="crm-input"
            placeholder="Cargo"
            value={form.jobTitle}
            onChange={(e) => setForm((c) => ({ ...c, jobTitle: e.target.value }))}
          />
          {link.error && (
            <span className="crm-error">
              {errorText(link.error, 'Não foi possível adicionar.')}
            </span>
          )}
          <div className="crm-quick-row">
            <button
              type="button"
              className="crm-btn is-small is-quiet"
              onClick={() => setAdding(false)}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="crm-btn is-small is-primary"
              disabled={link.isPending || (!form.phone && !form.email)}
            >
              Adicionar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
