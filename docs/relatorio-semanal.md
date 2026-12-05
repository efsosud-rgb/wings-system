# Modelo do relatório de sexta

Relatório curto para o Eric, toda sexta. Cabe numa tela. Número sem fonte não entra: sem dado, escreva "—" e o motivo.

```markdown
# Semana de dd/mm a dd/mm/aaaa

## Fechou

- <o que entrou na develop ou na produção, com o número do PR>

## Ficou

- <o que não terminou, por quê, e quando volta>

## Depende do Eric

- <decisão, merge, deploy, credencial, verba: o que é e o que trava enquanto não sair>

## Números

| Item                        | Esta semana | Semana anterior | Fonte                         |
| --------------------------- | ----------- | --------------- | ----------------------------- |
| Leads que chegaram          |             |                 | CRM (consulta usada)          |
| Gasto em anúncios (R$)      |             |                 | Painel de mídia / gerenciador |
| Testes verdes (API / total) |             |                 | CI do último merge na develop |
| Fluxos de ponta a ponta     |             |                 | passo "pnpm e2e" da CI        |

## Riscos

- <o que pode dar errado, com o achado ou a invariante ligada (docs/invariantes.md)>
```

## Números que já saem prontos

`tools/metricas` monta a parte de números a partir do GitHub (PRs juntados, rodadas do CI) e das
pastas de execução: tempo da tarefa até o staging, aprovados de primeira na revisão independente,
falhas reais contra testes instáveis, erros antes e depois da produção e as lições da semana. Ele
só lê: não altera PR, staging nem produção, e recusa a saída se encontrar e-mail, telefone, CPF ou
id longo solto. Rodar na sexta:

```bash
node tools/metricas/dist/cli.js --sexta AAAA-MM-DD --saida /tmp/numeros.md
```

A definição da semana (sábado 00:00 a sexta 24:00, horário de São Paulo) e o uso completo estão em
`tools/metricas/README.md`.
