# tools/metricas

Numbers for Eric's Friday report. Reads GitHub (merged PRs, CI rounds) and the agent execution
folders, and writes a markdown summary: PRs merged and time from the task to staging, first-round
approvals in the independent review, CI failures split into real errors and flaky tests, errors
found before production, incidents that reached production, and the week's new lessons.

Read-only. It never writes to staging or production, never changes a PR and never puts personal
data in the output: the markdown gates itself and fails instead of writing an e-mail, a phone, a
CPF or a bare long id.

## Running

```bash
pnpm --filter @wings/metricas build
node tools/metricas/dist/cli.js --sexta 2026-12-04
```

| Option        | Default                  | Meaning                                         |
| ------------- | ------------------------ | ----------------------------------------------- |
| `--sexta`     | today                    | Any day of the week; the report covers its week |
| `--execucoes` | `/opt/agentes/execucoes` | Root of the agent execution folders             |
| `--repo`      | current directory        | Checkout read for `docs/incidentes.md`          |
| `--saida`     | —                        | Also write the markdown to this file            |
| `--limite-gh` | `120`                    | Timeout in seconds for each `gh` call           |

The week runs from Saturday 00:00 to Friday 24:00, São Paulo time. Weeks are named by the Friday
they end on, and "today" (the default of `--sexta`) is the São Paulo day, never the UTC one: at
22:30 on a Friday `toISOString()` would already be Saturday and the report would come out empty.
`gh` must be installed and authenticated; without it the CI rows say "—" and the reason instead of
a zero, and the report still comes out.

A PR counts by its merge instant, not by the `gh` search range (which is whole UTC days): a merge
on either edge of the week is counted once. The review denominator only counts executions with a
review on file; the ones that started in the week and were never reviewed are listed apart, with
the reason. A missing duration is always "—" with the reason (no `INTEGRACAO.md` with `RESULTADO:
OK`, no execution for the task), never a zero, and an execution that started after the staging is
not used to measure the wait. Production incidents come from [docs/incidentes.md](../../docs/incidentes.md),
which the first incident creates from the template in `src/incidents.ts`.

The lesson parser reads the formats the folders use today: `- 02/11/2026 — …`,
`- **02/12/2026 — …**`, `## 03/12/2026 —`, `## 2026-12-02 ·`, a table row with a date column, and
`## N. Title` with the date in the file's H1 or, failing that, in the folder name.

## Tests

```bash
pnpm --filter @wings/metricas test
```

The calculations (week bounds, durations, review verdicts, CI classification, execution folders,
incidents, lessons) are pure functions pinned by `src/sources.test.ts` and `src/report.test.ts`.
