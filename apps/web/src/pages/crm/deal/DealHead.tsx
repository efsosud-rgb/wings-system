import {
  isCloseForecastOverdue,
  LEAD_NAME_MAX,
  LEAD_PIPELINE_LABELS,
  sourceBadgeOf,
  type Lead,
} from '@wings/shared';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useUpdateDeal } from '../../../api/crm.js';
import { useSellers, useStages, useUpdateLead, type LoadedLead } from '../../../api/leads.js';
import { Icon } from '../../../components/Icon.js';
import { LoadFailure } from '../../../components/LoadFailure.js';
import { failureReason } from '../../../lib/failure.js';
import { EnteredAt } from '../EnteredAt.js';
import { formatDay, money, parseMoney, stageTone } from '../format.js';
import { errorText, firstContactOf } from './helpers.js';

/** Whole days since the deal entered its stage: "0 dias", "1 dia", "12 dias". */
export function daysInStage(since: string, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - new Date(since).getTime()) / 86_400_000));
  return `${days} ${days === 1 ? 'dia' : 'dias'}`;
}

// --- head ------------------------------------------------------------------------------------

export function Head({
  data,
  canWrite,
  canAssign,
}: {
  data: LoadedLead;
  canWrite: boolean;
  canAssign: boolean;
}) {
  const { lead } = data;
  // Opened from the Central WhatsApp: back to the same conversation, with its filters.
  const back = (useLocation().state as { back?: unknown } | null)?.back;
  const stages = useStages(lead.pipeline ?? '');
  const update = useUpdateLead(lead.id);
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState('');
  const open = lead.work.won === null;
  const forecastOverdue = isCloseForecastOverdue({
    expectedCloseAt: lead.expectedCloseAt,
    won: lead.work.won,
  });
  const list = (stages.data?.stages ?? []).filter(
    (stage) => stage.active || stage.id === lead.work.stageId,
  );
  const currentIndex = list.findIndex((stage) => stage.id === lead.work.stageId);
  const badge = sourceBadgeOf(lead.origin.source);
  return (
    <header className="crm-deal-head">
      <div className="crm-deal-title">
        {typeof back === 'string' && back.startsWith('/crm-vendas/whatsapp') ? (
          <Link className="crm-btn is-quiet is-small" to={back}>
            ‹ Voltar à conversa
          </Link>
        ) : (
          <Link
            className="crm-btn is-quiet is-small"
            to={`/crm-vendas/negociacoes?funil=${lead.pipeline ?? 'expansao'}`}
          >
            ‹ Negociações
          </Link>
        )}
        <DealName lead={lead} canWrite={canWrite} />
        {lead.work.won === true && <span className="crm-status is-won">Ganha</span>}
        {lead.work.won === false && (
          <span className="crm-status is-lost">
            Perdida{lead.work.lostReason ? ` · ${lead.work.lostReason}` : ''}
          </span>
        )}
        {open && firstContactOf(data) && <span className="crm-badge is-new">Nova</span>}
        {lead.pipeline && <span className="crm-badge">{LEAD_PIPELINE_LABELS[lead.pipeline]}</span>}
        <span className={`crm-badge tone-${badge.tone}`}>{badge.label}</span>
        {lead.brand && <span className="crm-badge is-brand">{lead.brand}</span>}
        <span className="crm-head-spacer" />
        {canWrite && open && !losing && (
          <>
            <button
              type="button"
              className="crm-btn is-success"
              disabled={update.isPending}
              onClick={() => update.mutate({ won: true })}
            >
              Marcar venda
            </button>
            <button type="button" className="crm-btn is-danger" onClick={() => setLosing(true)}>
              Marcar perda
            </button>
          </>
        )}
        {canWrite && open && losing && (
          <form
            className="crm-quick-row"
            onSubmit={(event) => {
              event.preventDefault();
              update.mutate(
                { won: false, lostReason: reason },
                { onSuccess: () => setLosing(false) },
              );
            }}
          >
            <input
              className="crm-input"
              placeholder="Motivo da perda"
              value={reason}
              maxLength={200}
              autoFocus
              onChange={(e) => setReason(e.target.value)}
            />
            <button
              type="submit"
              className="crm-btn is-danger"
              disabled={reason.trim().length < 2 || update.isPending}
            >
              Confirmar perda
            </button>
            <button type="button" className="crm-btn is-quiet" onClick={() => setLosing(false)}>
              Cancelar
            </button>
          </form>
        )}
        {canWrite && !open && (
          <button
            type="button"
            className="crm-btn"
            disabled={update.isPending}
            onClick={() => update.mutate({ won: null })}
          >
            Reabrir
          </button>
        )}
      </div>
      <div className="crm-deal-facts">
        <span>
          Empresa <b>{lead.company?.name ?? '—'}</b>
        </span>
        <span>
          Valor <ValueEdit lead={lead} canWrite={canWrite} />
        </span>
        <span className={forecastOverdue ? 'is-overdue' : undefined}>
          Previsão de fechamento <ForecastEdit lead={lead} canWrite={canWrite} />
        </span>
        <span>
          Dono <OwnerEdit lead={lead} canAssign={canAssign} />
        </span>
        <span>
          Entrou em{' '}
          <b>
            <EnteredAt at={lead.enteredAt} source={lead.enteredAtSource} />
          </b>
        </span>
      </div>
      {list.length > 0 && (
        <div className="crm-stagebar" role="group" aria-label="Etapas">
          {list.map((stage, index) => (
            <button
              key={stage.id}
              type="button"
              className={
                index < currentIndex ? 'is-done' : index === currentIndex ? 'is-current' : ''
              }
              style={
                index <= currentIndex
                  ? (stageTone(stage.position) as React.CSSProperties)
                  : undefined
              }
              disabled={
                !canWrite ||
                !open ||
                update.isPending ||
                stage.id === lead.work.stageId ||
                !stage.active
              }
              title={`${stage.probability}% de chance`}
              onClick={() => update.mutate({ stageId: stage.id })}
            >
              {stage.name}
              {index === currentIndex && (
                <span className="crm-stage-days">
                  {' · '}
                  {daysInStage(lead.work.stageChangedAt ?? lead.createdAt)}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {stages.isError && (
        <LoadFailure what="as etapas" error={stages.error} onRetry={() => void stages.refetch()} />
      )}
      {update.error && (
        <p className="crm-error">
          {errorText(update.error, 'Não foi possível alterar a negociação.')}
        </p>
      )}
    </header>
  );
}

/** The estimated value, edited in place: blur or Enter saves. */
export function ValueEdit({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const deal = useUpdateDeal(lead.id);
  const [value, setValue] = useState<string | null>(null);
  if (!canWrite) return <b>{money(lead.valueCents, true)}</b>;
  return (
    <input
      className="crm-inline-edit"
      aria-label="Valor estimado"
      value={
        value ??
        (lead.valueCents === null
          ? ''
          : (lead.valueCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }))
      }
      placeholder="R$ 0,00"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (value === null) return;
        const cents = parseMoney(value);
        if (cents !== undefined && cents !== lead.valueCents) deal.mutate({ valueCents: cents });
        setValue(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** The expected close date: a date field, clearable, "vencida" when behind us. */
export function ForecastEdit({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const deal = useUpdateDeal(lead.id);
  const forecastOverdue = isCloseForecastOverdue({
    expectedCloseAt: lead.expectedCloseAt,
    won: lead.work.won,
  });
  return (
    <>
      {canWrite ? (
        <span className="crm-date-edit">
          <input
            type="date"
            className="crm-inline-edit"
            aria-label="Previsão de fechamento"
            value={lead.expectedCloseAt ?? ''}
            disabled={deal.isPending}
            onChange={(e) => {
              // A date input gives '' while a part is missing and the year
              // digit by digit; a full year is the sign the person finished.
              const next = e.target.value;
              if (next !== '' && Number(next.slice(0, 4)) < 2000) return;
              if (next !== (lead.expectedCloseAt ?? ''))
                deal.mutate({ expectedCloseAt: next || null });
            }}
          />
          {lead.expectedCloseAt && (
            <button
              type="button"
              className="crm-inline-clear"
              aria-label="Limpar previsão de fechamento"
              disabled={deal.isPending}
              onClick={() => deal.mutate({ expectedCloseAt: null })}
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </span>
      ) : (
        <b>{formatDay(lead.expectedCloseAt)}</b>
      )}
      {forecastOverdue && <span className="crm-forecast-overdue">vencida</span>}
    </>
  );
}

/** The owner: a select for who assigns, a name for everyone else. */
export function OwnerEdit({ lead, canAssign }: { lead: Lead; canAssign: boolean }) {
  const sellers = useSellers(canAssign);
  const update = useUpdateLead(lead.id);
  if (!canAssign) return <b>{lead.work.ownerName ?? '—'}</b>;
  return (
    <select
      className="crm-inline-edit"
      aria-label="Dono"
      value={lead.ownerEmployeeId ?? ''}
      // Without the list of sellers the select would show "sem dono" for a deal that has one.
      disabled={update.isPending || !sellers.data}
      title={
        sellers.isError
          ? `Não foi possível carregar os donos: ${failureReason(sellers.error)}`
          : undefined
      }
      onChange={(e) => update.mutate({ ownerEmployeeId: e.target.value || null })}
    >
      <option value="">— sem dono —</option>
      {!sellers.data && lead.ownerEmployeeId && (
        <option value={lead.ownerEmployeeId}>{lead.work.ownerName ?? '—'}</option>
      )}
      {(sellers.data?.sellers ?? [])
        .filter((s) => s.active || s.id === lead.ownerEmployeeId)
        .map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
    </select>
  );
}

/** The deal's name: a heading that becomes a field on click; Enter saves, Esc cancels. */
function DealName({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const deal = useUpdateDeal(lead.id);
  const [draft, setDraft] = useState<string | null>(null);
  const name = lead.name ?? 'Sem nome';
  if (!canWrite) return <h1>{name}</h1>;
  if (draft === null)
    return (
      <h1>
        <button
          type="button"
          className="crm-name-edit"
          aria-label={`Renomear ${name}`}
          title="Clique para renomear"
          onClick={() => setDraft(lead.name ?? '')}
        >
          {name}
        </button>
      </h1>
    );
  const save = () => {
    const next = draft.trim();
    if (next.length < 2 || next === lead.name) return setDraft(null);
    deal.mutate({ name: next }, { onSuccess: () => setDraft(null) });
  };
  return (
    <span className="crm-name-form">
      <input
        className="crm-input"
        aria-label="Nome da negociação"
        value={draft}
        maxLength={LEAD_NAME_MAX}
        autoFocus
        disabled={deal.isPending}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') setDraft(null);
        }}
        onBlur={() => deal.isPending || setDraft(null)}
      />
      {deal.error && (
        <span className="crm-error">{errorText(deal.error, 'Não foi possível renomear.')}</span>
      )}
    </span>
  );
}
