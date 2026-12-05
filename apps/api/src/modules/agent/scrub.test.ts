import { describe, expect, it } from 'vitest';
import { scrubDeep, scrubSensitive } from './scrub.js';

describe('what the agent is never shown', () => {
  it.each([
    ['CPF 123.456.789-09 do lead', 'CPF [CPF removido] do lead'],
    ['liga no (11) 91234-5678', 'liga no [telefone removido]'],
    ['whats +55 11 91234-5678', 'whats [telefone removido]'],
    ['+5511912345678', '[telefone removido]'],
    ['fulano@wingscompany.com.br', '[e-mail removido]'],
    // The local part can carry digits: the whole address still goes as an e-mail.
    ['ana.12345678@exemplo.com.br', '[e-mail removido]'],
    ['joao.11999998888@exemplo.com', '[e-mail removido]'],
    ['CNPJ 12.345.678/0001-95 da empresa', 'CNPJ [CNPJ removido] da empresa'],
    ['token EAAGm0PX4ZCpsBAKZCZBexample1234567890', 'token [token removido]'],
    ['sk-or-v1-abcdef0123456789abcdef', '[token removido]'],
    ['Authorization: Bearer abc.def-ghi_jkl012345678', 'Authorization: [token removido]'],
  ])('%s', (input, expected) => {
    expect(scrubSensitive(input)).toBe(expected);
  });

  it.each([
    ['CPF sem pontuação: 12345678909', 'CPF sem pontuação: [CPF removido]'],
    ['CNPJ sem pontuação: 11222333000181', 'CNPJ sem pontuação: [CNPJ removido]'],
    ['celular 11912345678', 'celular [telefone removido]'],
    ['fixo 1133334444', 'fixo [telefone removido]'],
    ['com o código do país 5511912345678', 'com o código do país [telefone removido]'],
  ])('%s', (input, expected) => {
    expect(scrubSensitive(input)).toBe(expected);
  });

  it('leaves campaign and account ids alone: the agent needs them', () => {
    const text = 'campanha 120252124379960076 na conta 4268586278, R$ 1.234,56 em 2026-09-21';
    expect(scrubSensitive(text)).toBe(text);
  });

  it('hides a CPF or CNPJ glued to a letter or a dot, which is still the document', () => {
    expect(scrubSensitive('cpf.52998224725')).toBe('cpf.[CPF removido]');
    expect(scrubSensitive('id52998224725')).toBe('id[CPF removido]');
    expect(scrubSensitive('cnpj.11222333000181')).toBe('cnpj.[CNPJ removido]');
  });

  it('leaves a digit run that only looks like a CPF, a CNPJ or a phone: an id is not one', () => {
    // 11 digits that fail the CPF check digits; 14 that fail the CNPJ ones; a DDD-less 11-digit id.
    const text = 'pedido 12345678901, contrato 11222333000180, protocolo 91234567890';
    expect(scrubSensitive(text)).toBe(text);
  });

  it('scrubs every string in a nested value and keeps the keys', () => {
    expect(
      scrubDeep({ nome: 'Leads SP', nota: ['ligar (11) 91234-5678'], gasto: 1200, vazio: null }),
    ).toEqual({ nome: 'Leads SP', nota: ['ligar [telefone removido]'], gasto: 1200, vazio: null });
  });
});
