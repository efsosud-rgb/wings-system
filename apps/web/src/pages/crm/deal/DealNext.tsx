import { LEAD_TASK_KIND_LABELS } from '@wings/shared';
import { useUpdateTask, type LoadedLead } from '../../../api/leads.js';
import { dueLabel, isPast } from '../format.js';
import type { Tab } from './helpers.js';

export function Countdown({ dueAt, inline }: { dueAt: string; inline?: boolean }) {
  const diff = new Date(dueAt).getTime() - Date.now();
  const late = diff < 0;
  const abs = Math.abs(diff);
  const hours = Math.floor(abs / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  const text =
    hours >= 48
      ? `${Math.floor(hours / 24)} d`
      : `${hours}h ${String(minutes).padStart(2, '0')}min`;
  const label = late ? `−${text}` : text;
  if (inline)
    return <span className={`crm-countdown is-inline ${late ? 'is-late' : 'is-ok'}`}>{label}</span>;
  return <div className={`crm-countdown ${late ? 'is-late' : 'is-ok'}`}>{label}</div>;
}

export function NextPanel({
  data,
  canWrite,
  onAct,
}: {
  data: LoadedLead;
  canWrite: boolean;
  onAct: (tab: Tab) => void;
}) {
  const update = useUpdateTask(data.lead.id);
  const open = data.tasks
    .filter((task) => !task.doneAt && task.kind !== 'first_contact')
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return (
    <>
      <section className="crm-panel">
        <h2>
          Próximas tarefas
          {canWrite && (
            <button type="button" className="crm-btn is-small" onClick={() => onAct('task')}>
              Criar tarefa
            </button>
          )}
        </h2>
        {open.length === 0 && <p className="crm-muted">Nenhuma tarefa aberta.</p>}
        {open.map((task) => (
          <label key={task.id} className={`crm-task-line${isPast(task.dueAt) ? ' is-late' : ''}`}>
            {canWrite && (
              <input
                type="checkbox"
                checked={false}
                disabled={update.isPending}
                onChange={() => update.mutate({ taskId: task.id, done: true })}
                aria-label={`Concluir ${task.title}`}
              />
            )}
            <span>
              {task.title}
              <div className="crm-task-when">
                {LEAD_TASK_KIND_LABELS[task.kind]} · {dueLabel(task.dueAt)}
                {isPast(task.dueAt) ? ' · atrasada' : ''} · {task.assigneeName ?? '—'}
              </div>
            </span>
          </label>
        ))}
      </section>
    </>
  );
}
