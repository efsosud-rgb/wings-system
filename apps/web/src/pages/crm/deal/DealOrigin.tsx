import {
  INSTAGRAM_SOURCE_LABELS,
  instagramCheckLabelOf,
  LEAD_CHECK_LABELS,
  normalizeInstagram,
  normalizeWebsite,
  type Lead,
  type LeadCheck,
} from '@wings/shared';
import { Fragment, type ReactNode } from 'react';
import { useCheckLead, useCorrectInstagram } from '../../../api/leads.js';

/** One form field and what the arrival check said about it; "—" and the reason when missing. */
function FieldCheckRow({
  label,
  value,
  check,
}: {
  label: string;
  value: ReactNode | null;
  /** null: a field that is not checked (shown without a badge). */
  check: LeadCheck | undefined | null;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <span className="crm-field-value">{value ?? '—'}</span>
        {check === null ? null : check ? (
          <span className={`crm-check is-${check.status}`}>{LEAD_CHECK_LABELS[check.status]}</span>
        ) : (
          <span className="crm-check is-nao_verificado">Não conferido ainda</span>
        )}
        {check?.reason ? <span className="crm-sub crm-check-reason">{check.reason}</span> : null}
      </dd>
    </>
  );
}

/** The tone of the badge, in the colours the other checks already use. */
const instagramToneOf = (check: NonNullable<Lead['instagramCheck']>) => {
  if (check.manual) return check.manual.verdict === 'confere' ? 'confere' : 'nao_confere';
  if (check.status === 'pendente') return 'pendente';
  if (check.status === 'confere') return 'confere';
  if (check.status === 'erro') return 'nao_verificado';
  return check.status === 'nao_encontrado' && check.verdict !== 'falso'
    ? 'nao_verificado'
    : 'nao_confere';
};

/**
 * The Instagram line of "Dados do formulário" when the worker checked the profile (docs/leads/
 * instagram.md): the status with its source and time, and a person's correction. Only people on
 * the team see it; the person who filled the form never does.
 */
function InstagramCheckRow({
  lead,
  check,
  canWrite,
}: {
  lead: Lead;
  check: NonNullable<Lead['instagramCheck']>;
  canWrite: boolean;
}) {
  const correct = useCorrectInstagram();
  const handle = lead.fields.instagram;
  const shown = check.profileUrl ? (
    <a href={check.profileUrl} target="_blank" rel="noopener noreferrer nofollow">
      @{normalizeInstagram(handle ?? '')}
    </a>
  ) : (
    handle
  );
  const when = check.checkedAt ? new Date(check.checkedAt).toLocaleString('pt-BR') : null;
  const facts = [
    check.status !== 'pendente' && check.status !== 'erro'
      ? `Fonte: ${INSTAGRAM_SOURCE_LABELS[check.source]}`
      : null,
    when ? `conferido em ${when}` : null,
    check.followers !== null ? `${check.followers.toLocaleString('pt-BR')} seguidores` : null,
    check.posts !== null ? `${check.posts.toLocaleString('pt-BR')} posts` : null,
  ].filter(Boolean);
  return (
    <>
      <dt>Instagram</dt>
      <dd>
        <span className="crm-field-value">{shown ?? '—'}</span>
        <span className={`crm-check is-${instagramToneOf(check)}`}>
          {instagramCheckLabelOf(check)}
        </span>
        {check.reason && !check.manual ? (
          <span className="crm-sub crm-check-reason">{check.reason}</span>
        ) : null}
        {facts.length > 0 ? (
          <span className="crm-sub crm-check-reason">{facts.join(' · ')}</span>
        ) : null}
        {check.manual ? (
          <span className="crm-sub crm-check-reason">
            Corrigido em {new Date(check.manual.at).toLocaleString('pt-BR')}; o resultado da
            conferência automática continua guardado.
          </span>
        ) : null}
        {canWrite && check.status !== 'pendente' ? (
          <span className="crm-check-actions">
            {check.manual?.verdict !== 'confere' ? (
              <button
                type="button"
                className="crm-btn is-small"
                disabled={correct.isPending}
                onClick={() => correct.mutate({ id: lead.id, verdict: 'confere' })}
              >
                Marcar como confere
              </button>
            ) : null}
            {check.manual?.verdict !== 'falso' ? (
              <button
                type="button"
                className="crm-btn is-small"
                disabled={correct.isPending}
                onClick={() => correct.mutate({ id: lead.id, verdict: 'falso' })}
              >
                Marcar como falso
              </button>
            ) : null}
            {check.manual ? (
              <button
                type="button"
                className="crm-btn is-small"
                disabled={correct.isPending}
                onClick={() => correct.mutate({ id: lead.id, verdict: null })}
              >
                Desfazer correção
              </button>
            ) : null}
            {correct.isError ? (
              <span className="crm-sub"> Não foi possível salvar agora.</span>
            ) : null}
          </span>
        ) : null}
      </dd>
    </>
  );
}

/**
 * "Dados do formulário": the five fields a lead form asks (name, WhatsApp,
 * Instagram, site, company and CNPJ), each with what the arrival check said,
 * and "Conferir de novo".
 */
const UTM_LABELS = {
  source: 'utm_source',
  medium: 'utm_medium',
  campaign: 'utm_campaign',
  content: 'utm_content',
  term: 'utm_term',
} as const;

/**
 * Where the lead came from, in full: the ad (campaign, set and ad, by the ids
 * the lead keeps), the visit (UTMs, RD's origin label, the form) and the
 * form's answers. Only what is known shows; nothing is filled in.
 */
export function OriginPanel({ lead }: { lead: Lead }) {
  const { origin } = lead;
  const ref = (item: { externalId: string; name: string | null } | null) =>
    item ? `${item.name ?? 'nome ainda não lido da conta'} · id ${item.externalId}` : null;
  const rows: { key: string; label: string; value: ReactNode }[] = [];
  const push = (key: string, label: string, value: ReactNode | null | undefined) => {
    if (value !== null && value !== undefined && value !== '') rows.push({ key, label, value });
  };
  if (origin.ad) {
    push('adPlatform', 'Plataforma', origin.ad.platform);
    push('adCampaign', 'Campanha', ref(origin.ad.campaign));
    push('adSet', 'Conjunto', ref(origin.ad.adSet));
    push('ad', 'Anúncio', ref(origin.ad.ad));
  } else if (origin.campaignName || origin.campaignId) {
    push('campaign', 'Campanha', origin.campaignName ?? origin.campaignId);
  }
  for (const [key, label] of Object.entries(UTM_LABELS) as [keyof typeof UTM_LABELS, string][])
    push(`utm:${key}`, label, origin.utm?.[key]);
  push('traffic', 'Origem no RD', origin.trafficSource);
  push('form', 'Formulário', origin.conversionIdentifier ?? origin.formId);
  push('page', 'Página', origin.landingPage);
  for (const [question, answer] of Object.entries(lead.formAnswers ?? {}))
    push(`answer:${question}`, question.replace(/_/g, ' '), answer);
  push('companyName', 'Nome da empresa', lead.fields.companyName);
  push('instagram', 'Instagram', lead.fields.instagram);
  push('website', 'Site', lead.fields.website);
  push('city', 'Cidade', lead.city);
  return (
    <section className="crm-panel" aria-label="Origem">
      <h2>Origem</h2>
      {rows.length === 0 ? (
        <p className="crm-sub">
          — A entrada não trouxe anúncio, UTM nem respostas de formulário para este lead.
        </p>
      ) : (
        <dl className="crm-kv">
          {rows.map((row) => (
            <Fragment key={row.key}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
    </section>
  );
}

export function FormFieldsPanel({ lead, canWrite }: { lead: Lead; canWrite: boolean }) {
  const recheck = useCheckLead();
  const { fields, checks } = lead;
  const site = fields.website;
  // Links only for what passed the format check: never an IP, never a broken @.
  const siteLink =
    site && normalizeWebsite(site) === site ? (
      <a href={site} target="_blank" rel="noopener noreferrer nofollow">
        {site.replace(/^https?:\/\//, '').replace(/\/$/, '')}
      </a>
    ) : (
      site
    );
  const instagramValue =
    fields.instagram && normalizeInstagram(fields.instagram) === fields.instagram ? (
      <a
        href={`https://www.instagram.com/${fields.instagram}/`}
        target="_blank"
        rel="noopener noreferrer nofollow"
      >
        @{fields.instagram}
      </a>
    ) : (
      fields.instagram
    );
  return (
    <section className="crm-panel" aria-label="Dados do formulário">
      <h2>Dados do formulário</h2>
      <dl className="crm-kv crm-checks">
        <FieldCheckRow label="Nome" value={lead.name} check={null} />
        <FieldCheckRow
          label="WhatsApp"
          value={lead.phone ? 'ver em Contato' : null}
          check={checks.whatsapp}
        />
        {lead.instagramCheck ? (
          <InstagramCheckRow lead={lead} check={lead.instagramCheck} canWrite={canWrite} />
        ) : (
          <FieldCheckRow label="Instagram" value={instagramValue} check={checks.instagram} />
        )}
        <FieldCheckRow label="Site" value={siteLink} check={checks.website} />
        <FieldCheckRow label="Nome da empresa" value={fields.companyName} check={null} />
        <FieldCheckRow label="CNPJ" value={fields.cnpj} check={checks.cnpj} />
      </dl>
      {canWrite ? (
        <p>
          <button
            type="button"
            className="crm-btn"
            disabled={recheck.isPending}
            onClick={() => recheck.mutate(lead.id)}
          >
            {recheck.isPending ? 'Conferindo…' : 'Conferir de novo'}
          </button>
          {recheck.isError ? (
            <span className="crm-sub"> Não foi possível conferir agora.</span>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
