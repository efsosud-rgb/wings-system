import { describe, expect, it } from 'vitest';
import { percent, reais, toCsv } from './csv.js';

describe('CSV for a Brazilian spreadsheet', () => {
  it('separates with semicolons and writes decimals with a comma', () => {
    expect(toCsv(['Campanha', 'Gasto'], [['LEAD | FORMS', 45.5]])).toBe(
      'Campanha;Gasto\r\nLEAD | FORMS;45,5',
    );
  });

  it('quotes a cell that holds the separator, a quote or a line break', () => {
    expect(toCsv(['Nome'], [['Reels; 15s'], ['Diz "oi"'], ['duas\nlinhas']])).toBe(
      'Nome\r\n"Reels; 15s"\r\n"Diz ""oi"""\r\n"duas\nlinhas"',
    );
  });

  it('does not let a text cell start a formula', () => {
    // A campanha, anúncio or público name is written by whoever creates it.
    for (const value of ['=HYPERLINK("http://evil.example")', '+1+1', '-2+3', '@SUM(A1:A2)']) {
      const cell = toCsv(['Nome'], [[value]]).split('\r\n')[1]!;
      expect(cell.startsWith(`'${value[0]}`) || cell.startsWith(`"'${value[0]}`)).toBe(true);
    }
    expect(toCsv(['A'], [['\tcmd']])).toBe("A\r\n'\tcmd");
    expect(toCsv(['A'], [['\rcmd']])).toBe('A\r\n"\'\rcmd"');
  });

  it('leaves a negative number a number', () => {
    expect(toCsv(['Margem'], [[-45.5]])).toBe('Margem\r\n-45,5');
  });

  it('leaves an unknowable figure empty, never zero', () => {
    expect(toCsv(['CPL'], [[reais(null)]])).toBe('CPL\r\n');
    expect(reais(4871)).toBe(48.71);
    expect(percent(1425)).toBe(1.43);
    expect(percent(null)).toBeNull();
  });
});
