import { LEAD_SUSPECT_REASONS, type Lead } from '@wings/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useClearSuspect, useUpdateTask, type LoadedLead } from '../../../api/leads.js';
import { useWhatsAppSoon, WHATSAPP_SOON_TEXT } from '../../../api/whatsapp.js';
import { Icon, type IconName } from '../../../components/Icon.js';
import { isPast } from '../format.js';
import { Countdown } from './DealNext.js';
import { deadlineLabel, firstContactOf, noWhatsAppOf, type Tab } from './helpers.js';

type Action = {
  tab: Tab;
  icon: IconName;
  label: string;
  /** Why the action is off; `tag` is its small print, "em breve" by default. */
  soon?: string;
  tag?: string;
  href?: string;
};
const ACTIONS: Action[] = [
  { tab: 'note', icon: 'edit', label: 'Anotação' },
  { tab: 'email', icon: 'mail', label: 'E-mail' },
  { tab: 'call', icon: 'phone', label: 'Ligação' },
  // Opens the conversation screen; a seller reads there and sends once the official number is live.
  { tab: 'whatsapp', icon: 'message', label: 'WhatsApp', href: 'whatsapp' },
  // Opens the Reunião section; agendar/iniciar wait there for the Google integration.
  { tab: 'meet', icon: 'video', label: 'Reunião' },
  { tab: 'task', icon: 'check', label: 'Tarefa' },
];

/**
 * One row of icon-and-label actions under the head: each opens the matching
 * register tab. WhatsApp and Reunião wait for their integrations; "Mais"
 * holds what is rarer (a meeting already held, the RD copy).
 */
export function ActionBar({
  lead,
  active,
  onAct,
}: {
  lead: Lead;
  active: Tab;
  onAct: (tab: Tab) => void;
}) {
  const [more, setMore] = useState(false);
  const whatsappSoon = useWhatsAppSoon();
  const noWhatsApp = noWhatsAppOf(lead);
  const actions = noWhatsApp
    ? ACTIONS.map((action) =>
        action.href ? { ...action, href: undefined, soon: noWhatsApp, tag: 'sem aceite' } : action,
      )
    : ACTIONS;
  return (
    <div className="crm-actions" role="toolbar" aria-label="Ações">
      {actions.map((action) =>
        action.href ? (
          <Link
            key={action.tab}
            className="crm-action"
            to={`/crm-vendas/negociacoes/${lead.id}/${action.href}`}
            aria-label={whatsappSoon ? `${action.label} (em breve)` : action.label}
            title={whatsappSoon ? WHATSAPP_SOON_TEXT : undefined}
          >
            <span className="crm-action-icon" aria-hidden="true">
              <Icon name={action.icon} size={18} />
            </span>
            <span>{action.label}</span>
            {whatsappSoon && <small>em breve</small>}
          </Link>
        ) : (
          <button
            key={action.tab}
            type="button"
            className={`crm-action${active === action.tab ? ' is-active' : ''}`}
            disabled={Boolean(action.soon)}
            title={action.soon}
            aria-label={
              action.soon ? `${action.label} (${action.tag ?? 'em breve'})` : action.label
            }
            onClick={() => onAct(action.tab)}
          >
            <span className="crm-action-icon" aria-hidden="true">
              <Icon name={action.icon} size={18} />
            </span>
            <span>{action.label}</span>
            {action.soon && <small>{action.tag ?? 'em breve'}</small>}
          </button>
        ),
      )}
      <span className="crm-action-more crm-menu">
        <button
          type="button"
          className={`crm-action${more ? ' is-active' : ''}`}
          aria-label="Mais"
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
        >
          <span className="crm-action-icon" aria-hidden="true">
            <Icon name="more" size={18} />
          </span>
          <span>Mais</span>
        </button>
        {more && (
          <div className="crm-menu-list" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMore(false);
                onAct('meeting');
              }}
            >
              Registrar reunião feita
            </button>
            {lead.crm && (
              <a role="menuitem" href={lead.crm.rdUrl} target="_blank" rel="noopener noreferrer">
                Abrir a cópia no RD CRM
              </a>
            )}
          </div>
        )}
      </span>
    </div>
  );
}

/** "Nova negociação: faça o primeiro contato até HH:MM" while the first-contact task is open. */
export function FirstContactStrip({
  data,
  canWrite,
  onAct,
}: {
  data: LoadedLead;
  canWrite: boolean;
  onAct: (tab: Tab) => void;
}) {
  const update = useUpdateTask(data.lead.id);
  const first = firstContactOf(data);
  if (!first || data.lead.work.won !== null) return null;
  const late = isPast(first.dueAt);
  return (
    <section className={`crm-strip${late ? ' is-late' : ''}`} aria-label="Primeiro contato">
      <Icon name={late ? 'alert' : 'clock'} size={16} />
      <div>
        <b>
          {late
            ? 'Nova negociação: o prazo do primeiro contato venceu'
            : `Nova negociação: faça o primeiro contato até ${deadlineLabel(first.dueAt)}`}
        </b>
        <div className="crm-sub">
          1 hora útil desde a chegada · <Countdown dueAt={first.dueAt} inline />
          {first.assigneeName ? ` · ${first.assigneeName}` : ''}
        </div>
      </div>
      {canWrite && (
        <div className="crm-quick-row">
          <button type="button" className="crm-btn is-small" onClick={() => onAct('call')}>
            Ligar
          </button>
          <button
            type="button"
            className="crm-btn is-small is-primary"
            disabled={update.isPending}
            onClick={() => update.mutate({ taskId: first.id, done: true })}
          >
            Contato feito
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Marked as a likely robot sign-up: the reasons in plain words. Nothing was
 * closed or lost; the seller confirms (Perdido) or clears the mark.
 */
export function SuspectStrip({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const clear = useClearSuspect();
  if (!lead.suspect) return null;
  return (
    <section className="crm-strip is-late" aria-label="Lead suspeito">
      <Icon name="alert" size={16} />
      <div>
        <b>Lead suspeito de robô: confirme antes de trabalhar</b>
        <ul className="crm-sub" style={{ margin: 0, paddingLeft: '1.1em' }}>
          {lead.suspect.reasons.map((reason) => (
            <li key={reason}>{LEAD_SUSPECT_REASONS[reason] ?? reason}</li>
          ))}
        </ul>
        <div className="crm-sub">
          Marcado em {new Date(lead.suspect.at).toLocaleString('pt-BR')}. Nada foi apagado nem
          marcado como perdido.
        </div>
        {clear.isError && <div className="crm-sub">Não deu para tirar a marca. Tente de novo.</div>}
      </div>
      {canWrite && (
        <div className="crm-quick-row">
          <button
            type="button"
            className="crm-btn is-small"
            disabled={clear.isPending}
            onClick={() => clear.mutate(lead.id)}
          >
            {clear.isPending ? 'Tirando…' : 'Não é robô'}
          </button>
        </div>
      )}
    </section>
  );
}
