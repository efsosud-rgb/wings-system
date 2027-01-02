import type { CrmStage, Lead, LeadNote, LeadTask } from '@wings/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DealPage } from './DealPage.js';

/**
 * The deal's register forms (note, task, call, meeting) and inline value edit:
 * the payload each one sends, and what the call form copies. Written before
 * splitting DealPage into smaller components, so the move has a net.
 */

const {
  dealMutate,
  leadMutate,
  taskMutate,
  noteMutate,
  createTaskMutate,
  activityMutate,
  queryState,
  idle,
  mutation,
} = vi.hoisted(() => ({
  dealMutate: vi.fn(),
  leadMutate: vi.fn(),
  taskMutate: vi.fn(),
  noteMutate: vi.fn(),
  createTaskMutate: vi.fn(),
  activityMutate: vi.fn(),
  queryState: {
    lead: null as Lead | null,
    tasks: [] as LeadTask[],
    notes: [] as LeadNote[],
    stages: [] as CrmStage[],
    permissions: {} as Record<string, string>,
  },
  idle: () => ({ data: undefined, isLoading: false, isError: false }),
  mutation: (mutate = vi.fn()) => ({ mutate, isPending: false, error: null }),
}));

const NOW = new Date('2026-10-06T14:00:00.000Z');

const lead = (over: Omit<Partial<Lead>, 'work'> & { work?: Partial<Lead['work']> }): Lead => ({
  id: 'l1',
  name: 'Pessoa Teste',
  email: 'teste@example.com',
  phone: '5511999990000',
  city: null,
  formAnswers: null,
  status: 'new',
  ownerEmployeeId: 'e1',
  firstMessage: null,
  whatsapp: null,
  origin: {
    clientId: 'c1',
    clientName: 'Wings Company',
    clientMapped: false,
    source: 'site_form',
    channel: null,
    landingPage: null,
    campaignId: null,
    campaignName: null,
    formId: null,
    trackingCode: null,
    externalId: null,
    ad: null,
    utm: null,
    trafficSource: null,
    conversionIdentifier: null,
  },
  pipeline: 'expansao',
  brand: null,
  valueCents: 4500000,
  expectedCloseAt: null,
  company: null,
  contacts: [],
  crm: null,
  consent: { legalBasis: null, consentedAt: null, source: null, text: null },
  googlePlaceId: null,
  fields: { instagram: null, website: null, companyName: null, cnpj: null },
  checks: {},
  aiSummary: null,
  suspect: null,
  instagramCheck: null,
  research: {
    state: 'none',
    summary: null,
    score: null,
    criteria: [],
    links: [],
    facts: null,
    error: null,
    updatedAt: null,
    costUsd: 0,
  },
  enteredAt: '2026-10-03T11:30:00.000Z',
  enteredAtSource: 'meta_created_time',
  createdAt: '2026-10-03T12:00:00.000Z',
  updatedAt: '2026-10-03T12:00:00.000Z',
  ...over,
  work: {
    stageId: 's1',
    stage: 'Sem contato',
    stageChangedAt: '2026-10-03T12:00:00.000Z',
    won: null,
    closedAt: null,
    lostReason: null,
    ownerName: 'Vendedor Teste',
    managedBy: 'wings',
    ...over.work,
  },
});

const stage = (over: Partial<CrmStage>): CrmStage => ({
  id: 's1',
  pipeline: 'expansao',
  name: 'Sem contato',
  position: 1,
  active: true,
  rdStageId: null,
  sofiaEntry: false,
  probability: 10,
  ...over,
});

vi.mock('../../api/lead-contact.js', () => ({
  useUpdateLeadContact: () => mutation(),
  useLeadContactChanges: () => ({ isPending: false, isError: false, data: undefined }),
}));
vi.mock('../../api/contact-opt-outs.js', () => ({
  useContactOptOuts: () => ({ data: undefined, isError: false }),
  useRecordContactOptOut: () => mutation(),
  useRevokeContactOptOut: () => mutation(),
}));

vi.mock('../../api/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../api/auth.js')>('../../api/auth.js');
  return {
    ...actual,
    useSession: () => ({
      data: {
        id: 'e1',
        fullName: 'Vendedor Teste',
        role: 'vendedor_expansao',
        permissions: queryState.permissions,
      },
    }),
  };
});

vi.mock('../../api/whatsapp.js', async () => {
  const actual =
    await vi.importActual<typeof import('../../api/whatsapp.js')>('../../api/whatsapp.js');
  return { ...actual, useWhatsAppSoon: () => false };
});

vi.mock('../../api/leads.js', () => ({
  useLead: () => ({
    isLoading: false,
    isError: false,
    data: {
      lead: queryState.lead,
      events: [],
      notes: queryState.notes,
      tasks: queryState.tasks,
      history: [],
      activities: [],
    },
  }),
  useSellers: idle,
  useStages: () => ({ data: { stages: queryState.stages }, isLoading: false, isError: false }),
  useUpdateLead: () => mutation(leadMutate),
  useUpdateTask: () => mutation(taskMutate),
  useCheckLead: () => mutation(),
  useClearSuspect: () => mutation(),
  useCorrectInstagram: () => mutation(),
  useAddNote: () => mutation(noteMutate),
  useCreateTask: () => mutation(createTaskMutate),
}));

vi.mock('../../api/google.js', () => ({ useGoogleStatus: idle }));

vi.mock('../../api/crm.js', () => ({
  useUpdateDeal: () => mutation(dealMutate),
  useAddActivity: () => mutation(activityMutate),
  useBrands: idle,
  useLinkContact: () => mutation(),
  useUnlinkContact: () => mutation(),
  useContacts: idle,
  useCompanies: idle,
  useLeadFiles: () => ({ data: [], isLoading: false, isError: false }),
  useRemoveLeadFile: () => mutation(),
  useSendLeadFile: () => ({ ...mutation(), mutateAsync: vi.fn() }),
  useGenerateSummary: () => mutation(),
  useMeetings: () => ({ data: undefined, isLoading: false, isError: true, error: null }),
  useMeeting: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
  useNextStepTask: () => mutation(),
  useCreateMeeting: () => mutation(),
  useUpdateMeeting: () => mutation(),
  useMeetingStep: () => mutation(),
  useUploadRecording: () => mutation(),
  fetchRecordingLink: vi.fn(),
  useMeetingTranscript: () => ({ data: undefined, isLoading: false, isError: false }),
  useNameSpeakers: () => mutation(),
  useRequestAnalysis: () => mutation(),
  useSummarySend: () => ({
    create: mutation(),
    edit: mutation(),
    approve: mutation(),
    refuse: mutation(),
    send: mutation(),
  }),
  useAskDeal: () => ({ ...mutation(), data: undefined, error: null }),
}));

vi.mock('./LeadEmailTab.js', () => ({
  LeadEmailTab: () => <div>Aba de e-mail</div>,
}));

const show = () =>
  render(
    <MemoryRouter initialEntries={['/crm-vendas/negociacoes/l1']}>
      <Routes>
        <Route path="/crm-vendas/negociacoes/:id" element={<DealPage />} />
      </Routes>
    </MemoryRouter>,
  );

const register = () =>
  screen.getByRole('tablist', { name: 'Registrar' }).closest('section') as HTMLElement;
const about = () => screen.getByRole('region', { name: 'Sobre a negociação' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  for (const fn of [
    dealMutate,
    leadMutate,
    taskMutate,
    noteMutate,
    createTaskMutate,
    activityMutate,
  ])
    fn.mockClear();
  queryState.permissions = { 'leads.read': 'own', 'leads.write': 'own' };
  queryState.lead = lead({});
  queryState.tasks = [];
  queryState.stages = [stage({})];
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the register forms', () => {
  it('sends a note', () => {
    show();
    const form = within(register());
    fireEvent.change(form.getByPlaceholderText('O que aconteceu? (fica só nesta negociação)'), {
      target: { value: 'Retornou a ligação' },
    });
    fireEvent.click(form.getByRole('button', { name: 'Anotar' }));
    expect(noteMutate).toHaveBeenCalledWith(
      { body: 'Retornou a ligação' },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it('sends a task with its kind, title and due time', () => {
    show();
    const form = within(register());
    fireEvent.click(form.getByRole('tab', { name: 'Tarefa' }));
    fireEvent.change(form.getByPlaceholderText('O que fazer'), {
      target: { value: 'Retornar contato' },
    });
    fireEvent.click(form.getByRole('button', { name: 'Criar tarefa' }));
    expect(createTaskMutate).toHaveBeenCalledWith(
      {
        kind: 'follow_up',
        title: 'Retornar contato',
        dueAt: new Date('2026-10-07T14:00:00.000Z').toISOString(),
      },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it('sends a call with its duration and note, and copies the phone', async () => {
    show();
    const form = within(register());
    fireEvent.click(form.getByRole('tab', { name: 'Ligação' }));
    fireEvent.change(form.getByPlaceholderText('Duração (min)'), {
      target: { value: '1.5' },
    });
    fireEvent.change(form.getByPlaceholderText('Observação'), {
      target: { value: 'Pediu retorno' },
    });
    fireEvent.click(form.getByRole('button', { name: 'Copiar telefone' }));
    expect(navigator.clipboard.writeText as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      '+5511999990000',
    );
    fireEvent.submit(form.getByRole('button', { name: 'Registrar ligação' }).closest('form')!);
    expect(activityMutate).toHaveBeenCalledWith(
      {
        kind: 'call',
        outcome: 'answered',
        durationSeconds: 90,
        note: 'Pediu retorno',
      },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it('sends a meeting with its date, participants, link and note', () => {
    show();
    const form = within(register());
    fireEvent.click(form.getByRole('tab', { name: 'Reunião' }));
    fireEvent.change(form.getByPlaceholderText('Participantes'), {
      target: { value: 'Pessoa A, Pessoa B' },
    });
    fireEvent.change(form.getByPlaceholderText('Link do Meet (https://meet.google.com/…)'), {
      target: { value: 'https://meet.google.com/abc-defg-hij' },
    });
    fireEvent.change(form.getByPlaceholderText('Pauta ou resultado'), {
      target: { value: 'Apresentação' },
    });
    fireEvent.click(form.getByRole('button', { name: 'Registrar reunião' }));
    expect(activityMutate).toHaveBeenCalledWith(
      {
        kind: 'meeting',
        at: new Date('2026-10-07T14:00:00.000Z').toISOString(),
        participants: 'Pessoa A, Pessoa B',
        meetUrl: 'https://meet.google.com/abc-defg-hij',
        note: 'Apresentação',
      },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });
});

describe('the value in place', () => {
  it('saves the parsed cents on blur when the value changed', () => {
    show();
    const input = within(about()).getByLabelText('Valor estimado');
    fireEvent.change(input, { target: { value: '1.234,56' } });
    fireEvent.blur(input);
    expect(dealMutate).toHaveBeenCalledWith({ valueCents: 123456 });
  });

  it('does not send anything when the value did not change', () => {
    show();
    const input = within(about()).getByLabelText('Valor estimado');
    fireEvent.blur(input);
    expect(dealMutate).not.toHaveBeenCalled();
  });
});
