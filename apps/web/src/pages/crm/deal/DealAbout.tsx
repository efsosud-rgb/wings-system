import {
  LEAD_CHANNEL_LABELS,
  LEAD_PIPELINE_LABELS,
  LEAD_SOURCE_LABELS,
  type Lead,
} from '@wings/shared';
import { useState, type ReactNode } from 'react';
import { useBrands, useUpdateDeal } from '../../../api/crm.js';
import { CompanyLink } from '../../../components/CompanyLink.js';
import { failureReason } from '../../../lib/failure.js';
import { EnteredAt } from '../EnteredAt.js';
import { formatDateTime } from '../format.js';
import { ForecastEdit, OwnerEdit, ValueEdit } from './DealHead.js';
import { errorText } from './helpers.js';

// --- left column -----------------------------------------------------------------------------

const FIELDS_KEY = 'crm.deal.fields';

interface Field {
  key: string;
  label: string;
  value: ReactNode;
}

/** The person's choice of fields and their order, kept in this browser only. */
function readFieldPrefs(): { order: string[]; hidden: string[] } | null {
  try {
    const raw = localStorage.getItem(FIELDS_KEY);
    return raw ? (JSON.parse(raw) as { order: string[]; hidden: string[] }) : null;
  } catch {
    return null;
  }
}

/** The fields in the person's order; new ones (a form's question never seen) go at the end. */
export function orderFields<T extends { key: string }>(
  fields: T[],
  prefs: { order: string[]; hidden: string[] } | null,
): { shown: T[]; all: T[] } {
  if (!prefs) return { shown: fields, all: fields };
  const rank = new Map(prefs.order.map((key, index) => [key, index] as const));
  const all = [...fields].sort(
    (a, b) =>
      (rank.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.key) ?? Number.MAX_SAFE_INTEGER),
  );
  return { shown: all.filter((field) => !prefs.hidden.includes(field.key)), all };
}

/**
 * "Sobre a negociação": every field of the deal and every answer of the
 * forms, the deal's own fields edited in place, the answers as the person
 * gave them. "Personalizar" chooses and orders the fields for this browser.
 */
export function AboutPanel({
  lead,
  canWrite,
  canAssign,
}: {
  lead: Lead;
  canWrite: boolean;
  canAssign: boolean;
}) {
  const { origin } = lead;
  const [prefs, setPrefs] = useState(readFieldPrefs);
  const [customizing, setCustomizing] = useState(false);
  const fields: Field[] = [
    { key: 'value', label: 'Valor', value: <ValueEdit lead={lead} canWrite={canWrite} /> },
    {
      key: 'forecast',
      label: 'Previsão',
      value: <ForecastEdit lead={lead} canWrite={canWrite} />,
    },
    { key: 'owner', label: 'Dono', value: <OwnerEdit lead={lead} canAssign={canAssign} /> },
    {
      key: 'pipeline',
      label: 'Funil',
      value: lead.pipeline ? LEAD_PIPELINE_LABELS[lead.pipeline] : '—',
    },
    { key: 'stage', label: 'Etapa', value: lead.work.stage ?? '—' },
    { key: 'company', label: 'Empresa', value: <CompanyEdit lead={lead} canWrite={canWrite} /> },
    ...(lead.pipeline === 'expansao'
      ? [{ key: 'brand', label: 'Marca', value: <BrandEdit lead={lead} canWrite={canWrite} /> }]
      : []),
    ...(lead.city ? [{ key: 'city', label: 'Cidade', value: lead.city }] : []),
    {
      key: 'source',
      label: 'Fonte',
      value: `${LEAD_SOURCE_LABELS[origin.source]}${origin.channel ? ` · ${LEAD_CHANNEL_LABELS[origin.channel]}` : ''}`,
    },
    {
      key: 'enteredAt',
      label: 'Entrou em',
      value: <EnteredAt at={lead.enteredAt} source={lead.enteredAtSource} />,
    },
    ...(origin.campaignName || origin.campaignId
      ? [{ key: 'campaign', label: 'Campanha', value: origin.campaignName ?? origin.campaignId }]
      : []),
    ...(origin.landingPage ? [{ key: 'page', label: 'Página', value: origin.landingPage }] : []),
    // Meta, TikTok and Google forms carry the moment the person submitted them (`consentedAt`).
    ...(lead.consent.consentedAt &&
    (origin.source === 'meta_lead_ads' ||
      origin.source === 'tiktok_lead_ads' ||
      origin.source === 'google_lead_form')
      ? [
          {
            key: 'form',
            label: 'Origem',
            value: `Preencheu o formulário em ${formatDateTime(lead.consent.consentedAt)}`,
          },
        ]
      : []),
    ...Object.entries(lead.formAnswers ?? {}).map(([question, answer]) => ({
      key: `answer:${question}`,
      label: question.replace(/_/g, ' '),
      value: answer,
    })),
    ...(lead.firstMessage
      ? [{ key: 'firstMessage', label: '1ª mensagem', value: lead.firstMessage }]
      : []),
    ...(lead.crm
      ? [
          {
            key: 'rd',
            label: 'RD CRM',
            value: (
              <a href={lead.crm.rdUrl} target="_blank" rel="noopener noreferrer">
                abrir a cópia
              </a>
            ),
          },
        ]
      : []),
    ...(lead.research.summary
      ? [
          {
            key: 'research',
            label: 'Pesquisa',
            value: (
              <details>
                <summary className="crm-sub">
                  Pesquisa automática
                  {lead.research.score !== null ? ` · perfil ${lead.research.score}/100` : ''}
                </summary>
                <p className="crm-sub" style={{ whiteSpace: 'pre-wrap' }}>
                  {lead.research.summary}
                </p>
              </details>
            ),
          },
        ]
      : []),
  ];
  const { shown, all } = orderFields(fields, prefs);
  const save = (next: { order: string[]; hidden: string[] } | null) => {
    setPrefs(next);
    try {
      if (next) localStorage.setItem(FIELDS_KEY, JSON.stringify(next));
      else localStorage.removeItem(FIELDS_KEY);
    } catch {
      // a private window: the choice lasts this page only
    }
  };
  const move = (key: string, by: -1 | 1) => {
    const order = all.map((field) => field.key);
    const index = order.indexOf(key);
    const target = index + by;
    if (target < 0 || target >= order.length) return;
    order.splice(index, 1);
    order.splice(target, 0, key);
    save({ order, hidden: prefs?.hidden ?? [] });
  };
  const toggle = (key: string) => {
    const hidden = prefs?.hidden ?? [];
    save({
      order: all.map((field) => field.key),
      hidden: hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key],
    });
  };
  return (
    <section className="crm-panel" aria-label="Sobre a negociação">
      <h2>
        Sobre a negociação
        <button
          type="button"
          className="crm-btn is-small is-quiet"
          aria-expanded={customizing}
          onClick={() => setCustomizing((v) => !v)}
        >
          {customizing ? 'Pronto' : 'Personalizar'}
        </button>
      </h2>
      {customizing ? (
        <div className="crm-fields-custom" role="group" aria-label="Campos">
          {all.map((field, index) => (
            <div key={field.key} className="crm-fields-row">
              <label>
                <input
                  type="checkbox"
                  checked={!prefs?.hidden.includes(field.key)}
                  onChange={() => toggle(field.key)}
                />
                {field.label}
              </label>
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                aria-label={`Subir ${field.label}`}
                disabled={index === 0}
                onClick={() => move(field.key, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                aria-label={`Descer ${field.label}`}
                disabled={index === all.length - 1}
                onClick={() => move(field.key, 1)}
              >
                ↓
              </button>
            </div>
          ))}
          <button type="button" className="crm-btn is-small is-quiet" onClick={() => save(null)}>
            Voltar ao padrão
          </button>
        </div>
      ) : (
        <dl className="crm-kv crm-about">
          {shown.map((field) => (
            <div key={field.key} style={{ display: 'contents' }}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** The company: a link, "Trocar" to name another (made or found by name), "Desligar". */
function CompanyEdit({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const deal = useUpdateDeal(lead.id);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  if (editing)
    return (
      <form
        className="crm-record-form"
        onSubmit={(event) => {
          event.preventDefault();
          deal.mutate({ companyName: name }, { onSuccess: () => setEditing(false) });
        }}
      >
        <input
          className="crm-input"
          aria-label="Nome da empresa"
          placeholder="Nome da empresa"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        {deal.error && (
          <span className="crm-error">{errorText(deal.error, 'Não foi possível salvar.')}</span>
        )}
        <div className="crm-quick-row">
          {lead.company && (
            <button
              type="button"
              className="crm-btn is-small is-quiet"
              onClick={() =>
                deal.mutate({ companyId: null }, { onSuccess: () => setEditing(false) })
              }
            >
              Desligar
            </button>
          )}
          <button
            type="button"
            className="crm-btn is-small is-quiet"
            onClick={() => setEditing(false)}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="crm-btn is-small is-primary"
            disabled={name.trim().length < 2 || deal.isPending}
          >
            Salvar
          </button>
        </div>
      </form>
    );
  return (
    <span className="crm-about-company">
      {lead.company ? (
        <CompanyLink id={lead.company.id}>{lead.company.name}</CompanyLink>
      ) : (
        <span className="crm-muted">Nenhuma</span>
      )}
      {lead.company?.clientId && <span className="crm-sub"> · já é cliente</span>}
      {canWrite && (
        <button
          type="button"
          className="crm-btn is-small is-quiet"
          onClick={() => {
            setName(lead.company?.name ?? '');
            setEditing(true);
          }}
        >
          {lead.company ? 'Trocar' : '+ Definir'}
        </button>
      )}
    </span>
  );
}

/** The brand of interest (Expansão): one of the brands registered as clients. */
export function BrandEdit({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const deal = useUpdateDeal(lead.id);
  const brands = useBrands();
  if (!canWrite) return <>{lead.brand ?? '—'}</>;
  return (
    <>
      <select
        className="crm-select"
        aria-label="Marca"
        value={lead.origin.clientMapped ? lead.origin.clientId : ''}
        // Without the brand list the select would show "Sem marca" for a deal that has one.
        disabled={deal.isPending || !brands.data}
        title={
          brands.isError
            ? `Não foi possível carregar as marcas: ${failureReason(brands.error)}`
            : undefined
        }
        onChange={(e) => deal.mutate({ brandClientId: e.target.value || null })}
      >
        <option value="">{lead.brand ? `${lead.brand} (não cadastrada)` : 'Sem marca'}</option>
        {!brands.data && lead.origin.clientMapped && (
          <option value={lead.origin.clientId}>{lead.brand ?? lead.origin.clientName}</option>
        )}
        {(brands.data?.brands ?? []).map((brand) => (
          <option key={brand.clientId} value={brand.clientId}>
            {brand.name}
          </option>
        ))}
      </select>
      {deal.error && (
        <span className="crm-error">{errorText(deal.error, 'Não foi possível salvar.')}</span>
      )}
    </>
  );
}
