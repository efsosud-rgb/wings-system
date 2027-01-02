import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useLeadFiles, useUpdateDeal } from '../../../api/crm.js';
import type { LoadedLead } from '../../../api/leads.js';
import { CompanyLink } from '../../../components/CompanyLink.js';
import { LoadFailure } from '../../../components/LoadFailure.js';

/** One card of the right column: a title with its count, "Adicionar", and the rows. */
function AssocCard({
  title,
  count,
  onAdd,
  soon,
  children,
}: {
  title: string;
  /** `null` when the count could not be loaded: it shows "—", never a made-up 0. */
  count: number | null;
  onAdd?: () => void;
  soon?: string;
  children?: ReactNode;
}) {
  return (
    <section className="crm-panel crm-assoc" aria-label={`${title}: ${count ?? '—'}`}>
      <h2>
        <span>
          {title} <span className="crm-count">{count ?? '—'}</span>
        </span>
        {soon ? (
          <button type="button" className="crm-btn is-small is-quiet" disabled title={soon}>
            em breve
          </button>
        ) : (
          onAdd && (
            <button type="button" className="crm-btn is-small is-quiet" onClick={onAdd}>
              + Adicionar
            </button>
          )
        )}
      </h2>
      {children}
    </section>
  );
}

/** Contatos, Empresa, Propostas and Arquivos, with counts, as HubSpot keeps them on the right. */
export function AssociationCards({
  data,
  canWrite,
  onAddContact,
  onAddFile,
  onShowFiles,
}: {
  data: LoadedLead;
  canWrite: boolean;
  onAddContact: () => void;
  onAddFile: () => void;
  onShowFiles: () => void;
}) {
  const { lead } = data;
  const deal = useUpdateDeal(lead.id);
  const files = useLeadFiles(lead.id);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  return (
    <>
      <AssocCard
        title="Contatos"
        count={lead.contacts.length}
        onAdd={canWrite ? onAddContact : undefined}
      >
        {lead.contacts.length === 0 ? (
          <p className="crm-muted">A pessoa da negociação, ao lado.</p>
        ) : (
          lead.contacts.map((contact) => (
            <div key={contact.id} className="crm-assoc-row">
              <Link to={`/crm-vendas/contatos/${contact.id}`}>{contact.name ?? 'Sem nome'}</Link>
              <span className="crm-sub">
                {contact.jobTitle ?? (contact.primary ? 'principal' : '')}
              </span>
            </div>
          ))
        )}
      </AssocCard>
      <AssocCard
        title="Empresa"
        count={lead.company ? 1 : 0}
        onAdd={canWrite && !lead.company && !naming ? () => setNaming(true) : undefined}
      >
        {lead.company && (
          <div className="crm-assoc-row">
            <CompanyLink id={lead.company.id}>{lead.company.name}</CompanyLink>
            {lead.company.clientId && <span className="crm-sub">já é cliente</span>}
          </div>
        )}
        {!lead.company && !naming && <p className="crm-muted">Nenhuma empresa ligada.</p>}
        {naming && (
          <form
            className="crm-record-form"
            onSubmit={(event) => {
              event.preventDefault();
              deal.mutate({ companyName: name }, { onSuccess: () => setNaming(false) });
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
            <div className="crm-quick-row">
              <button
                type="button"
                className="crm-btn is-small is-quiet"
                onClick={() => setNaming(false)}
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
        )}
      </AssocCard>
      <AssocCard title="Propostas" count={0} soon="Em breve: propostas feitas e enviadas daqui">
        <p className="crm-muted">Nenhuma proposta.</p>
      </AssocCard>
      <AssocCard
        title="Arquivos"
        count={files.data ? files.data.length : null}
        onAdd={canWrite ? onAddFile : undefined}
      >
        {files.isLoading && <p className="crm-muted">Carregando…</p>}
        {files.isError && (
          <LoadFailure
            what="os arquivos"
            error={files.error}
            onRetry={() => void files.refetch()}
          />
        )}
        {files.isSuccess && files.data.length === 0 && <p className="crm-muted">Nenhum arquivo.</p>}
        {files.data && files.data.length > 0 && (
          <>
            {files.data.slice(0, 3).map((file) => (
              <div key={file.id} className="crm-assoc-row">
                <button type="button" className="crm-link-btn" onClick={onShowFiles}>
                  {file.name}
                </button>
              </div>
            ))}
            {files.data.length > 3 && (
              <button type="button" className="crm-link-btn crm-sub" onClick={onShowFiles}>
                Ver todos
              </button>
            )}
          </>
        )}
      </AssocCard>
    </>
  );
}
