// docs/incidentes.md: errors that reached production. One table per occurrence, read by the
// "Erros na produção" row. The file is created by the first incident; an absent file means zero
// and the report says why.
export const INCIDENTS_PATH = 'docs/incidentes.md';

export interface Incident {
  date: string;
  title: string;
  origin: string;
  detectedIn: string;
  /** "—" when the incident has no PR or issue tied to it. */
  pr: string;
  status: string;
}

export const INCIDENT_TEMPLATE = `<!--
  Incidentes que chegaram à produção. Regra: um registro por incidente, na tabela do mês.
  Colunas: Data (AAAA-MM-DD do momento em produção), Incidente (uma linha, sem dado pessoal),
  Origem (PR/tarefa que introduziu, ou "desconhecida"), Detectado (tela, monitor, cliente, auditoria),
  PR/Issue (número ou "—") e Situação (corrigido no PR #n / aberto / tolerado).
  Só ids e contagens: nada de nome, telefone ou e-mail de lead, cliente ou funcionário.
  Este arquivo é lido por tools/metricas (linha "Erros na produção" do relatório de sexta).
-->
# Incidentes em produção

Erros que chegaram à produção e não foram pegos na revisão, no CI nem no staging.

| Data | Incidente | Origem | Detectado | PR/Issue | Situação |
| ---- | --------- | ------ | --------- | -------- | -------- |
`;

export const INCIDENTS_HEADING = '# Incidentes em produção';

export function parseIncidents(markdown: string): Incident[] {
  const incidents: Incident[] = [];
  let inComment = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.includes('<!--')) inComment = true;
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 6) continue;
    const [date = '', title = '', origin = '', detectedIn = '', pr = '', status = ''] = cells;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || /^-+$/.test(date)) continue;
    incidents.push({ date, title, origin, detectedIn, pr, status });
  }
  return incidents;
}
