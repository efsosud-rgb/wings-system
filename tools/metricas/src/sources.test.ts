import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyFailure, dedupeFailures, failedStepNames, type CiFailure } from './ci.js';
import { readExecutions } from './execution-dir.js';
import { parseIncidents } from './incidents.js';
import { datedLessons, weeklyLessons } from './lessons.js';
import {
  formatDuration,
  isInPeriod,
  localDate,
  medianOf,
  weekContaining,
  weekPeriod,
} from './period.js';
import { reviewOf, verdictOf } from './review.js';

// A fixed week: Saturday 28/11/2026 00:00 to Friday 04/12/2026 24:00, São Paulo time.
const WEEK = weekPeriod('2026-12-04');
const at = (iso: string) => Date.parse(iso);

/** An execution folder with only the files the test needs. */
function execution(
  root: string,
  name: string,
  files: Record<string, string>,
  mtime?: string,
): string {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    const path = join(folder, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  if (mtime) utimesSync(folder, new Date(mtime), new Date(mtime));
  return folder;
}

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'met01-'));
}

describe('the week', () => {
  it('starts on the Saturday after the previous Friday and ends on Saturday, São Paulo time', () => {
    expect(WEEK.startDate).toBe('2026-11-28');
    expect(WEEK.endDate).toBe('2026-12-05');
    expect(WEEK.label).toBe('28/11 a 04/12');
    // 00:00 on 28/11 in São Paulo (UTC-3) is 03:00 UTC.
    expect(new Date(WEEK.start).toISOString()).toBe('2026-11-28T03:00:00.000Z');
    expect(new Date(WEEK.end).toISOString()).toBe('2026-12-05T03:00:00.000Z');
  });

  it('puts each weekday in the week that ends on its Friday', () => {
    expect(weekContaining('2026-12-04')).toBe('2026-12-04'); // Friday
    expect(weekContaining('2026-12-05')).toBe('2026-12-11'); // a Saturday starts its own week
    expect(weekContaining('2026-11-28')).toBe('2026-12-04'); // the Saturday that opens this week
    expect(weekContaining('2026-12-02')).toBe('2026-12-04'); // Wednesday
    expect(weekContaining('2026-11-30')).toBe('2026-12-04'); // Monday
    expect(weekContaining('2026-11-29')).toBe('2026-12-04'); // Sunday
  });

  it('refuses an impossible date and a non-Friday for the bounds', () => {
    expect(() => weekContaining('2026-02-30')).toThrow(/inválida/);
    expect(() => weekPeriod('2026-12-03')).toThrow(/sexta/);
  });

  it('includes the first instant and excludes the last', () => {
    expect(isInPeriod(WEEK.start, WEEK)).toBe(true);
    expect(isInPeriod(WEEK.end - 1, WEEK)).toBe(true);
    expect(isInPeriod(WEEK.end, WEEK)).toBe(false);
    expect(isInPeriod(null, WEEK)).toBe(false);
  });

  it('rounds a duration to minutes and never shows a fraction', () => {
    expect(formatDuration(45 * 60_000)).toBe('45 min');
    expect(formatDuration(2 * 3_600_000)).toBe('2 h');
    expect(formatDuration(2 * 3_600_000 + 16 * 60_000)).toBe('2 h 16 min');
    expect(formatDuration(50 * 3_600_000)).toBe('2 dias 2 h');
  });

  it('takes the middle value, and null when there is nothing', () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([5])).toBe(5);
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('review verdicts', () => {
  it('reads the verdict line after markdown and a byte-order mark', () => {
    expect(verdictOf('﻿**VEREDITO: APROVADO**')).toBe('aprovado');
    expect(verdictOf('VEREDITO: APROVADO COM RESSALVAS')).toBe('aprovado_com_ressalvas');
    expect(verdictOf('**VEREDITO: REPROVADO**')).toBe('reprovado');
    expect(verdictOf('## Veredito: Aprovado com ressalvas')).toBe('aprovado_com_ressalvas');
  });

  it('never guesses: a file without VEREDITO is desconhecido', () => {
    expect(verdictOf('# Revisão\nTudo certo, aprovado.')).toBe('desconhecido');
  });

  it('falls back to the "primeira revisão" sentence only when the verdict line is missing', () => {
    expect(verdictOf('Ressalva: a primeira revisão reprovou por um teste falso.')).toBe(
      'reprovado',
    );
    expect(verdictOf('Isto é uma primeira revisão e passou.')).toBe('aprovado');
  });

  it('lists numbered blockers one line each', () => {
    const text = [
      'VEREDITO: REPROVADO',
      '',
      '## Bloqueios',
      '',
      '1. **Race between start and poll.** The click overwrites `connected`.',
      '2. **Missing test for the cap.**',
      '',
      '## Ressalvas',
      '1. Prettier no diff.',
    ].join('\n');
    expect(reviewOf(text)).toEqual({
      verdict: 'reprovado',
      reason:
        '**Race between start and poll.** The click overwrites `connected`.; **Missing test for the cap.**',
    });
  });

  it('reads blockers written as headed sections and says "nenhum" when there are none', () => {
    const headed =
      'VEREDITO: REPROVADO\n\n## Bloqueios\n\n### B1. Personal data in the error\n\nMore text.\n';
    expect(reviewOf(headed).reason).toBe('Personal data in the error');
    const clean =
      'VEREDITO: APROVADO\n\n## Bloqueios\n\nNenhum.\n\n## Ressalvas\n\n1. Front-end not checked.\n';
    expect(reviewOf(clean)).toEqual({ verdict: 'aprovado', reason: 'Front-end not checked.' });
  });

  it('says the reason is missing instead of inventing one', () => {
    expect(reviewOf('VEREDITO: REPROVADO\n').reason).toBe('reprovado sem bloqueio listado');
    expect(reviewOf('sem linha').reason).toMatch(/sem a linha VEREDITO/);
  });
});

describe('CI failures', () => {
  const step = (name: string, message: string) =>
    `${name}\tcheck\t2026-12-02T01:29:10.4270793Z ${message}`;

  it('calls a port already in use, a starved lock table and a jsdom unhandled error "flaky"', () => {
    expect(
      classifyFailure(step('e2e', 'Error: listen EADDRINUSE: address already in use')).kind,
    ).toBe('flaky');
    expect(classifyFailure(step('test', 'ERROR: out of shared memory (53200)')).kind).toBe('flaky');
    expect(classifyFailure(step('test', 'Unhandled Errors  1')).kind).toBe('flaky');
    expect(classifyFailure(step('test', 'Test timed out in 5000ms')).kind).toBe('flaky');
  });

  it('calls an assertion, a type error, a failed test file and the 600-line check "real"', () => {
    const assertion = classifyFailure(
      step('test', 'AssertionError: expected [ 7 ] to deeply equal [ 5 ]'),
    );
    expect(assertion.kind).toBe('real');
    expect(assertion.evidence).toMatch(/asserção falhou: AssertionError: expected/);
    expect(classifyFailure(step('typecheck', 'src/a.ts(1,1): error TS2322: bad')).kind).toBe(
      'real',
    );
    expect(classifyFailure(step('test', ' FAIL  src/modules/x/foo.test.ts > case')).kind).toBe(
      'real',
    );
    expect(
      classifyFailure(step('size', 'Arquivo novo com 700 linhas (máximo 600): x.ts')).kind,
    ).toBe('real');
  });

  it('classes a real error hidden behind a timeout as a real error, not as flaky', () => {
    // The first rule that matches decides; a real assertion in a timed-out test is still real.
    const mixed = [
      step('test', 'Test timed out in 30000ms.'),
      step('test', 'AssertionError: expected 1 to be 2'),
    ].join('\n');
    expect(classifyFailure(mixed).kind).toBe('real');
    // A bare timeout stays flaky even when the runner adds its wrapper line.
    const timeout = [
      step('test', 'Test timed out in 30000ms.'),
      step('run', 'Command failed with exit code 1'),
    ].join('\n');
    expect(classifyFailure(timeout).kind).toBe('flaky');
  });

  it('does not take a test name that says "rate limit" for a rate-limit error', () => {
    expect(
      classifyFailure(
        step('test', '✓ a timeout and a rate limit answer 502 in words, count the call'),
      ).kind,
    ).toBe('indeterminado');
    expect(classifyFailure(step('clone', 'API rate limit exceeded for user ID 1')).kind).toBe(
      'flaky',
    );
  });

  it('keeps the message without the job and timestamp, and cuts it short', () => {
    const long = 'x'.repeat(400);
    const { evidence } = classifyFailure(step('Fluxos', `AssertionError: ${long}`));
    expect(evidence).not.toContain('Fluxos');
    expect(evidence).not.toContain('2026-12-02');
    expect(evidence.length).toBeLessThan(200);
  });

  it('masks the values a failed assertion dumps, so the evidence never repeats them', () => {
    const { evidence } = classifyFailure(
      step('test', "AssertionError: expected [ '120210000000007' ] to deeply equal [ '5' ]"),
    );
    expect(evidence).toContain('[omitido]');
    expect(evidence).not.toContain('120210000000007');
    expect(evidence).toContain('AssertionError');
  });

  it('never puts an unrecognised failure in either pile', () => {
    expect(classifyFailure(step('test', 'something nobody described')).kind).toBe('indeterminado');
    expect(classifyFailure(null).kind).toBe('sem_log');
  });

  it('reads the step names from the log lines', () => {
    const log = [
      step('Run pnpm -r test', 'x'),
      'Run pnpm build\tcheck\t2026-12-02T01:00:00Z y',
      '',
    ].join('\n');
    expect(failedStepNames(log)).toEqual(['Run pnpm -r test', 'Run pnpm build']);
  });

  it('counts a run once even when two rules match it', () => {
    const failure = (runId: number): CiFailure => ({
      runId,
      branch: 'b',
      headSha: 's',
      createdAt: 0,
      steps: [],
      kind: 'flaky',
      evidence: 'e',
    });
    expect(dedupeFailures([failure(1), failure(1), failure(2)])).toHaveLength(2);
  });
});

describe('execution folders', () => {
  it('reads the start, the last review, the PR and the staging instant', () => {
    const root = tempRoot();
    execution(root, 'd-t999-20261202-0030', {
      'meta.json': JSON.stringify({ inicio: '2026-12-02T00:57:03+00:00' }),
      'PR.txt': '95\n',
      'revisao-1/REVISAO.md': 'VEREDITO: REPROVADO\n',
      'revisao-2/REVISAO.md': 'VEREDITO: APROVADO COM RESSALVAS\n',
      'revisao-2/REVISADO_SHA.txt': 'abc123\n',
      'INTEGRACAO.md':
        '# Integração\n\nRESULTADO: OK\n\n- Início: 2026-12-02T02:10:00+00:00\n- Fim: 2026-12-02T02:18:18+00:00\n',
    });
    const [found] = readExecutions(root);
    expect(found?.id).toBe('d-t999-20261202-0030');
    expect(found?.task).toBe('d-t999');
    expect(found?.startedAt).toBe(at('2026-12-02T00:57:03Z'));
    expect(found?.prNumber).toBe(95);
    expect(found?.review?.round).toBe(2);
    expect(found?.review?.sha).toBe('abc123');
    expect(found?.stagingAt).toBe(at('2026-12-02T02:10:00Z'));
  });

  it('uses the folder name when meta.json is missing and ignores a failed integration', () => {
    const root = tempRoot();
    execution(root, 'd-t998-20261201-1430', {
      'INTEGRACAO.md': 'RESULTADO: FALHOU\n- Início: 2026-12-01T17:30:00+00:00\n',
    });
    const [found] = readExecutions(root);
    expect(found?.startedAt).toBe(at('2026-12-01T17:30:00Z'));
    expect(found?.stagingAt).toBeNull();
    expect(found?.review).toBeNull();
    expect(found?.prNumber).toBeNull();
  });

  it('ignores folders that are not executions', () => {
    const root = tempRoot();
    mkdirSync(join(root, 'not-an-execution'));
    mkdirSync(join(root, 'd-t997-20261201-1430'));
    expect(readExecutions(root).map((item) => item.id)).toEqual(['d-t997-20261201-1430']);
  });

  it('fails loudly when the folder does not exist', () => {
    expect(() => readExecutions(join(tempRoot(), 'nada'))).toThrow(/não encontrada/);
  });

  it('takes the task name and branch from meta.json, so a folder with a date range is found', () => {
    const root = tempRoot();
    execution(root, 'arq-20261130-20261201-0000', {
      'meta.json': JSON.stringify({
        tarefa: 'arq-20261130',
        branch: 'agente/arq-20261130-20261201-0000',
        inicio: '2026-12-01T00:00:03Z',
      }),
    });
    const [found] = readExecutions(root);
    expect(found?.task).toBe('arq-20261130');
    expect(found?.branch).toBe('agente/arq-20261130-20261201-0000');
    expect(found?.date).toBe('2026-12-01');
  });

  it('falls back to the folder name when meta.json is broken', () => {
    const root = tempRoot();
    execution(root, 'd-t994-20261202-0030', { 'meta.json': '{ not json' });
    const [found] = readExecutions(root);
    expect(found?.task).toBe('d-t994');
    expect(found?.branch).toBeNull();
    expect(found?.date).toBe('2026-12-02');
  });
});

describe('incidents and lessons', () => {
  it('reads incident rows and skips the template comment and the header', () => {
    const markdown = [
      '<!-- | 2026-01-01 | exemplo | -->',
      '| Data | Incidente | Origem | Detectado | PR/Issue | Situação |',
      '| ---- | --------- | ------ | --------- | -------- | -------- |',
      '| 2026-12-02 | duplicates | PR #95 | cliente | — | aberto |',
    ].join('\n');
    expect(parseIncidents(markdown)).toEqual([
      {
        date: '2026-12-02',
        title: 'duplicates',
        origin: 'PR #95',
        detectedIn: 'cliente',
        pr: '—',
        status: 'aberto',
      },
    ]);
  });

  it('reads dated lessons in both date styles and keeps only the week', () => {
    const notebook = [
      '## 2026-12-02 · a test that passed for the wrong reason',
      '## 03/12/2026 — the gate caught an old test',
      '## 2026-11-20 — old news',
    ].join('\n');
    expect(datedLessons(notebook).map((lesson) => lesson.date)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-11-20',
    ]);
    const weekly = weeklyLessons(
      [
        { executionId: 'x', markdown: notebook },
        { executionId: 'y', markdown: '## 02/12/2026 — a different lesson with its own heading' },
      ],
      WEEK,
    );
    // Two lessons from x and one different one from y; the 20/11 lesson stays out.
    expect(weekly).toHaveLength(3);
    expect(weekly.map((lesson) => lesson.source).sort()).toEqual(['x', 'x', 'y']);
  });

  it('keeps a bullet lesson title before the bold "Regra"', () => {
    const weekly = weeklyLessons(
      [
        {
          executionId: 'd',
          markdown: '- **02/12/2026 — worktree refused.** **Regra:** check first.',
        },
      ],
      WEEK,
    );
    expect(weekly[0]?.heading).toBe('worktree refused');
  });

  it('reads the plain bullet format used by lint01 and t044b', () => {
    // The real shape: "- 02/11/2026 — title. Regra: …", a bullet with no bold and no heading.
    const notebook = [
      '# LIÇÕES — lint01',
      '',
      '- 02/12/2026 — O `tsc` da API acusou 47 erros. Regra: rode o typecheck.',
      '- 02/12/2026 — A leitura ao pé da letra deu 78 falsos alarmes. Regra: confira cada achado.',
    ].join('\n');
    expect(datedLessons(notebook).map((lesson) => lesson.date)).toEqual([
      '2026-12-02',
      '2026-12-02',
    ]);
    expect(weeklyLessons([{ executionId: 'lint01', markdown: notebook }], WEEK)).toHaveLength(2);
  });

  it('reads "## N. Title" lessons dated by the file title (the d-t105 and d-t108 shape)', () => {
    const notebook = [
      '# Lições da execução — d-t105 (03/12/2026)',
      '',
      '## 1. Mutação precisa reverter o comportamento original inteiro',
      '',
      '- **O que aconteceu:**…',
      '## 2. Campo obrigatório novo em `packages/shared` quebra fixtures do web',
    ].join('\n');
    expect(datedLessons(notebook)).toEqual([
      { date: '2026-12-03', heading: 'Mutação precisa reverter o comportamento original inteiro' },
      {
        date: '2026-12-03',
        heading: 'Campo obrigatório novo em `packages/shared` quebra fixtures do web',
      },
    ]);
    expect(weeklyLessons([{ executionId: 'd-t105', markdown: notebook }], WEEK)).toHaveLength(2);
  });

  it('reads the table format with a date column', () => {
    const notebook = [
      '# LIÇÕES — d-t035a',
      '| Data | O que houve | Regra | Pega por |',
      '| --- | --- | --- | --- |',
      '| 01/11/2026 | Dois testes novos falharam. | Fixe as colunas do banco. | x |',
    ].join('\n');
    const [lesson] = datedLessons(notebook);
    expect(lesson?.date).toBe('2026-11-01');
    expect(lesson?.heading).toBe('Dois testes novos falharam');
  });

  it('says no date for "## N. Title" when neither the file nor the folder has one', () => {
    const notebook = '# Lições\n\n## 1. A lesson with no date anywhere\n';
    expect(datedLessons(notebook)).toEqual([]);
    expect(datedLessons(notebook, '2026-12-03')[0]?.date).toBe('2026-12-03');
  });
});

describe('the default day', () => {
  it('is the São Paulo day, so Friday 22:30 is still Friday and not Saturday', () => {
    // 2026-12-05T01:30:00Z is Friday 04/12 22:30 in São Paulo (UTC-3), not Saturday in UTC.
    expect(localDate(at('2026-12-05T01:30:00Z'))).toBe('2026-12-04');
    expect(weekContaining(localDate(at('2026-12-05T01:30:00Z')))).toBe('2026-12-04');
    expect(localDate(at('2026-12-05T02:59:00Z'))).toBe('2026-12-04');
    expect(localDate(at('2026-12-05T03:00:00Z'))).toBe('2026-12-05');
  });
});
