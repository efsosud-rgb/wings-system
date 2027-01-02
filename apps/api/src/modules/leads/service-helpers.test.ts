import { WINGS_CLIENT_ID } from '@wings/shared';
import { describe, expect, it } from 'vitest';
import {
  answersPhone,
  attributionColumns,
  brandOfLink,
  isStaleArrival,
  isWorkableLead,
  LEAD_LIST_LIMIT,
  NUMBER_IN_ATTENDANCE_REPLY,
  RD_ECHO_WINDOW_MS,
  SITE_FORM_RETURN_MIN_AGE_MS,
  STALE_ARRIVAL_HOURS,
  withFormFields,
  type IncomingLead,
} from './service.js';

/** Pure helpers of the lead service, tested before splitting the file into parts. */

const incoming = (over: Partial<IncomingLead> = {}): IncomingLead => ({
  source: 'site_form',
  clientId: WINGS_CLIENT_ID,
  clientMapped: false,
  event: { kind: 'lead.received.site_form' },
  ...over,
});

describe('attributionColumns', () => {
  it('trims each column, drops the empty ones and caps at 500 characters', () => {
    expect(
      attributionColumns({
        utmSource: '  meta  ',
        utmMedium: '',
        utmCampaign: 'x'.repeat(600),
        fbclid: null,
        adPlatform: 'meta',
      }),
    ).toEqual({
      utmSource: 'meta',
      utmCampaign: 'x'.repeat(500),
      adPlatform: 'meta',
    });
  });

  it('returns nothing for a conversion without attribution', () => {
    expect(attributionColumns(null)).toEqual({});
    expect(attributionColumns(undefined)).toEqual({});
    expect(attributionColumns({ utmSource: '   ' })).toEqual({});
  });
});

describe('isWorkableLead', () => {
  it('is true only for an open lead that has an owner or a stage', () => {
    const base = {
      won: null,
      closedAt: null,
      ownerEmployeeId: 'e1',
      stageId: 's1',
      stage: 'Sem contato',
    };
    expect(isWorkableLead(base)).toBe(true);
    expect(isWorkableLead({ ...base, ownerEmployeeId: null, stageId: null, stage: null })).toBe(
      false,
    );
    expect(isWorkableLead({ ...base, won: true })).toBe(false);
    expect(isWorkableLead({ ...base, won: false })).toBe(false);
    expect(isWorkableLead({ ...base, closedAt: new Date('2026-10-01T12:00:00Z') })).toBe(false);
  });
});

describe('isStaleArrival', () => {
  const now = new Date('2026-10-06T14:00:00.000Z');

  it('is true only when the origin is older than STALE_ARRIVAL_HOURS', () => {
    expect(isStaleArrival({ originCreatedAt: new Date('2026-10-05T13:00:00.000Z') }, now)).toBe(
      true,
    );
    expect(isStaleArrival({ originCreatedAt: new Date('2026-10-05T15:00:00.000Z') }, now)).toBe(
      false,
    );
    expect(isStaleArrival({ originCreatedAt: new Date('2026-10-05T14:00:00.000Z') }, now)).toBe(
      false,
    );
    expect(isStaleArrival({ originCreatedAt: null }, now)).toBe(false);
    expect(isStaleArrival({}, now)).toBe(false);
    expect(STALE_ARRIVAL_HOURS).toBe(24);
  });
});

describe('withFormFields', () => {
  it('lifts name, phone and the other form fields out of the answers', () => {
    const result = withFormFields(
      incoming({
        formAnswers: {
          'Qual o seu nome?': 'Pessoa Teste',
          WhatsApp: '5511999990000',
          'Nome da empresa': 'Empresa Teste',
          Site: 'empresa-teste.com.br',
          Instagram: '@empresa_teste',
        },
      }),
    );
    expect(result.name).toBe('Pessoa Teste');
    expect(result.phone).toBe('5511999990000');
    expect(result.fields).toEqual({
      name: 'Pessoa Teste',
      whatsapp: '5511999990000',
      companyName: 'Empresa Teste',
      website: 'empresa-teste.com.br',
      instagram: '@empresa_teste',
    });
  });

  it('keeps the values that came by name or in fields over the answers, and ignores empty ones', () => {
    const result = withFormFields(
      incoming({
        name: '  Nome Direto  ',
        phone: '   ',
        fields: { companyName: 'Direta' },
        formAnswers: {
          'Qual o seu nome?': 'Nome da Resposta',
          WhatsApp: '5511999990000',
          'Nome da empresa': 'Empresa da Resposta',
        },
      }),
    );
    expect(result.name).toBe('  Nome Direto  ');
    expect(result.phone).toBe('5511999990000');
    expect(result.fields?.companyName).toBe('Direta');
    expect(result.fields?.name).toBe('Nome da Resposta');
  });
});

describe('answersPhone', () => {
  it('reads only a WhatsApp question with a number in it', () => {
    expect(answersPhone({ WhatsApp: '5511999990000' })).toBe('5511999990000');
    expect(answersPhone({ 'Qual o seu nome?': 'Pessoa Teste' })).toBeNull();
    expect(answersPhone({ WhatsApp: 'Prefiro WhatsApp' })).toBeNull();
    expect(answersPhone(null)).toBeNull();
  });
});

describe('small constants and link brands', () => {
  it('keeps the brand of a link null for Wings Company and the name for another client', () => {
    expect(brandOfLink({ id: WINGS_CLIENT_ID, name: 'Wings Company' })).toBeNull();
    expect(brandOfLink({ id: 'c2', name: 'Marca Teste' })).toBe('Marca Teste');
  });

  it('keeps the published limits', () => {
    expect(LEAD_LIST_LIMIT).toBe(200);
    expect(SITE_FORM_RETURN_MIN_AGE_MS).toBe(10 * 60 * 1000);
    expect(RD_ECHO_WINDOW_MS).toBe(60 * 60 * 1000);
  });

  it('keeps the number-in-attendance refusal code', () => {
    expect(NUMBER_IN_ATTENDANCE_REPLY.error).toBe('number_in_attendance');
  });
});
