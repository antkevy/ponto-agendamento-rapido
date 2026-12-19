# Testes de banco (PostgreSQL descartável)

Testes **reais** de SQL: aplicam toda a cadeia de migrações do repositório
(sem o bootstrap destrutivo `20261126020000`) e verificam comportamento com
asserções que falham alto. Nunca rodam contra produção: o runner recria os
schemas `public`/`auth`/`storage` do banco alvo e só aceita host local.

```bash
# 1) Precisa de PostgreSQL 17+ e psql no PATH.
# 2) Aponte para um banco DESCARTAVEL (será apagado/recriado):
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/agendai_test node tests/db/run.mjs
```

O que é coberto (schema/comportamento da `main`):

- §3 isolamento de `lookup_client_appointments` entre dois estabelecimentos
  com o **mesmo contato** (código de acesso por estabelecimento, como a
  função da main descobre o tenant) e código/contato errados retornando 0.
- §2.3 insert com campos financeiros bloqueado para `authenticated` mesmo
  com o GUC `agendai.subscription_booking` falsificado; UPDATE não
  financeiro do dono continua permitido.
- §5 cancelamento pelo cliente com mais de 24h, recusa do cancelamento
  tardio (<24h), idempotência, cancelamento/conclusão pelo estabelecimento
  e outro dono sem alcançar a agenda alheia.
- §7/§9 benefícios dentro da tolerância `planos.grace_usage_days` após o
  fim do período e nenhum benefício com a tolerância vencida.
- §13 contagem contratado/usado/disponível de `get_subscription_benefits`,
  isolamento por estabelecimento e `anon` sem EXECUTE na RPC.

Não coberto porque veio dos PRs #1/#2 não mergeados e não existe na main
(voltar quando os PRs forem recuperados): ledger
`reserved → consumed | released`, escopo explícito por estabelecimento nas
RPCs do cliente, troca de plano agendada, estornos/disputas,
`lookup_client_benefits` e aceite de política no agendamento. Detalhes no
cabeçalho de `assertions.sql`.

Não coberto localmente (exige staging/Supabase local com PostgREST e Stripe
Sandbox): concorrência entre duas conexões simultâneas, entrega real de
webhooks, checkout/portal. Ver `docs/STRIPE_TEST_MATRIX.md`.
