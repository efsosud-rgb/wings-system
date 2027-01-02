import {
  LEAD_CALL_OUTCOME_LABELS,
  LEAD_CALL_OUTCOMES,
  LEAD_TASK_KIND_LABELS,
  LEAD_TASK_KINDS,
  type Lead,
  type LeadCallOutcome,
  type LeadTaskKind,
} from '@wings/shared';
import { useState, type RefObject } from 'react';
import { useAddActivity } from '../../../api/crm.js';
import { useAddNote, useCreateTask } from '../../../api/leads.js';
import { formatPhone, toLocalInput } from '../format.js';
import { errorText, type Tab } from './helpers.js';

export function Register({
  lead,
  tab,
  onTab,
  ref,
}: {
  lead: Lead;
  tab: Tab;
  onTab: (tab: Tab) => void;
  ref: RefObject<HTMLElement | null>;
}) {
  const setTab = onTab;
  const note = useAddNote(lead.id);
  const task = useCreateTask(lead.id);
  const activity = useAddActivity(lead.id);
  const [body, setBody] = useState('');
  const [taskForm, setTaskForm] = useState({
    kind: 'follow_up' as LeadTaskKind,
    title: '',
    dueAt: toLocalInput(new Date(Date.now() + 86_400_000)),
  });
  const [call, setCall] = useState({
    outcome: 'answered' as LeadCallOutcome,
    minutes: '',
    note: '',
  });
  const [meeting, setMeeting] = useState({
    at: toLocalInput(new Date(Date.now() + 86_400_000)),
    participants: '',
    meetUrl: '',
    note: '',
  });
  const error = note.error ?? task.error ?? activity.error;
  const tabs: [Tab, string, boolean][] = [
    ['note', 'Anotação', false],
    ['task', 'Tarefa', false],
    ['call', 'Ligação', false],
    ['meeting', 'Reunião', false],
  ];
  return (
    <section className="crm-panel" ref={ref} id="registrar">
      <div className="crm-record-tabs" role="tablist" aria-label="Registrar">
        {tabs.map(([key, label, disabled]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'is-active' : ''}
            disabled={disabled}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'note' && (
        <form
          className="crm-record-form"
          onSubmit={(e) => {
            e.preventDefault();
            note.mutate({ body }, { onSuccess: () => setBody('') });
          }}
        >
          <textarea
            className="crm-textarea"
            placeholder="O que aconteceu? (fica só nesta negociação)"
            value={body}
            maxLength={4000}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="crm-quick-row">
            <button
              type="submit"
              className="crm-btn is-primary"
              disabled={note.isPending || body.trim().length === 0}
            >
              Anotar
            </button>
          </div>
        </form>
      )}
      {tab === 'task' && (
        <form
          className="crm-record-form"
          onSubmit={(e) => {
            e.preventDefault();
            task.mutate(
              {
                kind: taskForm.kind,
                title: taskForm.title,
                dueAt: new Date(taskForm.dueAt).toISOString(),
              },
              { onSuccess: () => setTaskForm((c) => ({ ...c, title: '' })) },
            );
          }}
        >
          <div className="crm-row">
            <select
              className="crm-select"
              value={taskForm.kind}
              onChange={(e) => setTaskForm((c) => ({ ...c, kind: e.target.value as LeadTaskKind }))}
            >
              {LEAD_TASK_KINDS.filter((k) => k !== 'first_contact').map((k) => (
                <option key={k} value={k}>
                  {LEAD_TASK_KIND_LABELS[k]}
                </option>
              ))}
            </select>
            <input
              className="crm-input"
              type="datetime-local"
              value={taskForm.dueAt}
              onChange={(e) => setTaskForm((c) => ({ ...c, dueAt: e.target.value }))}
            />
          </div>
          <input
            className="crm-input"
            placeholder="O que fazer"
            value={taskForm.title}
            maxLength={160}
            onChange={(e) => setTaskForm((c) => ({ ...c, title: e.target.value }))}
          />
          <div className="crm-quick-row">
            <button
              type="submit"
              className="crm-btn is-primary"
              disabled={task.isPending || taskForm.title.trim().length < 2}
            >
              Criar tarefa
            </button>
          </div>
        </form>
      )}
      {tab === 'call' && (
        <form
          className="crm-record-form"
          onSubmit={(e) => {
            e.preventDefault();
            activity.mutate(
              {
                kind: 'call',
                outcome: call.outcome,
                durationSeconds: call.minutes ? Math.round(Number(call.minutes) * 60) : undefined,
                note: call.note || undefined,
              },
              { onSuccess: () => setCall({ outcome: 'answered', minutes: '', note: '' }) },
            );
          }}
        >
          <div className="crm-row">
            <select
              className="crm-select"
              value={call.outcome}
              onChange={(e) =>
                setCall((c) => ({ ...c, outcome: e.target.value as LeadCallOutcome }))
              }
            >
              {LEAD_CALL_OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {LEAD_CALL_OUTCOME_LABELS[o]}
                </option>
              ))}
            </select>
            <input
              className="crm-input"
              type="number"
              min={0}
              max={600}
              placeholder="Duração (min)"
              value={call.minutes}
              onChange={(e) => setCall((c) => ({ ...c, minutes: e.target.value }))}
            />
          </div>
          <textarea
            className="crm-textarea"
            placeholder="Observação"
            value={call.note}
            maxLength={2000}
            onChange={(e) => setCall((c) => ({ ...c, note: e.target.value }))}
          />
          <div className="crm-quick-row">
            {lead.phone && <CopyPhone phone={lead.phone} />}
            <button type="submit" className="crm-btn is-primary" disabled={activity.isPending}>
              Registrar ligação
            </button>
          </div>
        </form>
      )}
      {tab === 'meeting' && (
        <form
          className="crm-record-form"
          onSubmit={(e) => {
            e.preventDefault();
            activity.mutate(
              {
                kind: 'meeting',
                at: new Date(meeting.at).toISOString(),
                participants: meeting.participants || undefined,
                meetUrl: meeting.meetUrl || undefined,
                note: meeting.note || undefined,
              },
              {
                onSuccess: () =>
                  setMeeting((c) => ({ ...c, participants: '', meetUrl: '', note: '' })),
              },
            );
          }}
        >
          <div className="crm-row">
            <input
              className="crm-input"
              type="datetime-local"
              value={meeting.at}
              onChange={(e) => setMeeting((c) => ({ ...c, at: e.target.value }))}
            />
            <input
              className="crm-input"
              placeholder="Participantes"
              value={meeting.participants}
              maxLength={500}
              onChange={(e) => setMeeting((c) => ({ ...c, participants: e.target.value }))}
            />
          </div>
          <input
            className="crm-input"
            placeholder="Link do Meet (https://meet.google.com/…)"
            value={meeting.meetUrl}
            onChange={(e) => setMeeting((c) => ({ ...c, meetUrl: e.target.value }))}
          />
          <textarea
            className="crm-textarea"
            placeholder="Pauta ou resultado"
            value={meeting.note}
            maxLength={2000}
            onChange={(e) => setMeeting((c) => ({ ...c, note: e.target.value }))}
          />
          <div className="crm-quick-row">
            <button type="submit" className="crm-btn is-primary" disabled={activity.isPending}>
              Registrar reunião
            </button>
          </div>
        </form>
      )}
      {error && <p className="crm-error">{errorText(error, 'Não foi possível registrar.')}</p>}
    </section>
  );
}

/** The phone to dial, as text, with a button that copies it; "Copiado" for a moment after. */
function CopyPhone({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="crm-copy-phone">
      <span className="crm-call-number-inline">{formatPhone(phone)}</span>
      <button
        type="button"
        className="crm-btn is-quiet"
        aria-label="Copiar telefone"
        onClick={() => {
          void navigator.clipboard
            ?.writeText(`+${phone}`)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => undefined);
        }}
      >
        {copied ? 'Copiado' : 'Copiar'}
      </button>
    </span>
  );
}
