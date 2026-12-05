<!--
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
