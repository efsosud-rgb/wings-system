import { useRef, useState, type RefObject } from 'react';
import { Link, useParams } from 'react-router-dom';
import { hasPermission, permissionScope, useSession } from '../../api/auth.js';
import { useLead } from '../../api/leads.js';
import { LoadFailure } from '../../components/LoadFailure.js';
import { CallPanel } from './CallPanel.js';
import { CompanyResearchPanel } from './CompanyResearchPanel.js';
import { ContactOptOutStrip } from './ContactOptOutStrip.js';
import { DealSummary } from './DealSummary.js';
import { DealTabs, type View } from './DealTabs.js';
import { GooglePlacePanel } from './GooglePlacePanel.js';
import { ActionBar, FirstContactStrip, SuspectStrip } from './deal/DealActions.js';
import { AboutPanel, BrandEdit } from './deal/DealAbout.js';
import { AssociationCards } from './deal/DealAssociations.js';
import { ContactPanel } from './deal/DealContacts.js';
import { Head } from './deal/DealHead.js';
import { NextPanel } from './deal/DealNext.js';
import { FormFieldsPanel, OriginPanel } from './deal/DealOrigin.js';
import { Register } from './deal/DealRegister.js';
import { noWhatsAppOf, type Tab } from './deal/helpers.js';

/**
 * The deal's page: who and how much on top, the stage bar you click, win or
 * lose; on the left the contact, the company and where it came from; in the
 * middle what you register (note, task, call, e-mail) and one timeline; on
 * the right what is next and the first-contact clock.
 */

export function DealPage() {
  const { id } = useParams<{ id: string }>();
  const session = useSession();
  const loaded = useLead(id);
  const canWrite = hasPermission(session.data, 'leads.write');
  // Only who edits deals and may assign them (the Admin) picks the owner; for everyone else it is read-only.
  const canAssign = canWrite && hasPermission(session.data, 'leads.assign');
  const [tab, setTab] = useState<Tab>('note');
  const [view, setView] = useState<View>('history');
  const [calling, setCalling] = useState(false);
  const register = useRef<HTMLElement>(null);
  const sections = useRef<HTMLElement>(null);
  const filePick = useRef<HTMLInputElement>(null);
  const contacts = useRef<{ add: () => void }>(null);
  if (loaded.isLoading)
    return (
      <div className="crm-page">
        <p className="crm-muted" style={{ padding: 'var(--space-5)' }}>
          Carregando…
        </p>
      </div>
    );
  // A failed request is not "not found": say why (a 404 reads "não foi encontrado").
  if (!loaded.data)
    return (
      <div className="crm-page">
        <div className="crm-empty">
          {loaded.isError ? (
            <LoadFailure
              what="a negociação"
              error={loaded.error}
              onRetry={() => void loaded.refetch()}
            />
          ) : (
            <span>Negociação não encontrada ou fora do seu alcance.</span>
          )}
          <Link className="crm-btn" to="/crm-vendas/negociacoes">
            Voltar às negociações
          </Link>
        </div>
      </div>
    );
  const data = loaded.data;
  const scrollTo = (ref: RefObject<HTMLElement | null>) =>
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  // E-mail lives in the sections below; everything else is registered in "Registrar".
  const act = (next: Tab) => {
    // "Ligação" opens the call panel, never the browser's tel: prompt.
    if (next === 'call') {
      setCalling(true);
      return;
    }
    if (next === 'email' || next === 'meet') {
      setView(next === 'email' ? 'email' : 'meetings');
      scrollTo(sections);
      return;
    }
    setTab(next);
    scrollTo(register);
  };
  const show = (next: View) => {
    setView(next);
    scrollTo(sections);
  };
  const addFile = () => {
    show('files');
    // The input only exists once the tab is on screen.
    setTimeout(() => filePick.current?.click(), 0);
  };
  return (
    <div className="crm-page">
      <div className="crm-page-scroll" style={{ padding: 0 }}>
        {/* A refresh failed: what was loaded stays on screen, with the reason above it. */}
        {loaded.isError && (
          <div style={{ padding: 'var(--space-2) var(--space-5)' }}>
            <LoadFailure
              what="a negociação"
              error={loaded.error}
              onRetry={() => void loaded.refetch()}
            />
          </div>
        )}
        <Head data={data} canWrite={canWrite} canAssign={canAssign} />
        {canWrite && <ActionBar lead={data.lead} active={tab} onAct={act} />}
        {calling && (
          <CallPanel
            leadId={data.lead.id}
            name={data.lead.name}
            phone={data.lead.phone}
            canWrite={canWrite}
            noWhatsApp={noWhatsAppOf(data.lead)}
            onClose={() => setCalling(false)}
          />
        )}
        <div className="crm-deal-body">
          <div className="crm-stack">
            <AboutPanel lead={data.lead} canWrite={canWrite} canAssign={canAssign} />
            <OriginPanel lead={data.lead} />
            {data.lead.googlePlaceId && hasPermission(session.data, 'prospecting.use') && (
              <GooglePlacePanel leadId={data.lead.id} />
            )}
            <FormFieldsPanel lead={data.lead} canWrite={canWrite} />
            <CompanyResearchPanel
              research={data.lead.research}
              lead={data.lead}
              canWrite={canWrite}
            />
            <ContactPanel data={data} canWrite={canWrite} ref={contacts} />
          </div>
          <div className="crm-stack is-center">
            <SuspectStrip lead={data.lead} canWrite={canWrite} />
            <ContactOptOutStrip
              leadId={data.lead.id}
              canWrite={canWrite}
              canRevoke={permissionScope(session.data, 'leads.assign') === 'all'}
            />
            <FirstContactStrip data={data} canWrite={canWrite} onAct={act} />
            <DealSummary lead={data.lead} canWrite={canWrite} />
            <NextPanel data={data} canWrite={canWrite} onAct={act} />
            {canWrite && <Register lead={data.lead} tab={tab} onTab={setTab} ref={register} />}
            <DealTabs
              data={data}
              view={view}
              onView={setView}
              canWrite={canWrite}
              onCreateTask={() => act('task')}
              onRegisterMeeting={() => act('meeting')}
              client={
                data.lead.pipeline === 'expansao' ? (
                  <BrandEdit lead={data.lead} canWrite={canWrite} />
                ) : undefined
              }
              pickRef={filePick}
              ref={sections}
            />
          </div>
          <div className="crm-stack">
            <AssociationCards
              data={data}
              canWrite={canWrite}
              onAddContact={() => contacts.current?.add()}
              onAddFile={addFile}
              onShowFiles={() => show('files')}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export { noWhatsAppOf } from './deal/helpers.js';
export { daysInStage } from './deal/DealHead.js';
export { orderFields } from './deal/DealAbout.js';
