# Testes de banco (PostgreSQL descartável)

Testes **reais** de SQL: aplicam toda a cadeia de migrações do repositório
(sem o bootstrap destrutivo `20261126020000`) e verificam comportamento com
asserções que falham alto. Nunca rodam contra produção: o runner recria os
schemas `public`/`auth`/`storage` do banco alvo e só aceita host local.

```bash
# 1) Precisa de PostgreSQL 17+ e psql no PATH.
# 2) Aponte para um banco DESCARTAVEL (será apagado/recriado):
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres node tests/db/run.mjs
```

O que é coberto:

- §3 isolamento de `lookup_client_appointments` entre dois estabelecimentos
  com o **mesmo contato e o mesmo código de acesso** (e sem contexto).
- §2.3 campos financeiros de `agendamentos` bloqueados para `authenticated`
  mesmo com o GUC `agendai.subscription_booking` falsificado; UPDATE não
  financeiro continua permitido.
- §4/§5 ciclo do ledger `reserved → consumed | released`: cancelamento cedo,
  tardio, pelo estabelecimento, no-show, conclusão e idempotência.
- §9 snapshot de `grace_usage_days`, bloqueio de reserva em período expirado,
  tolerância dentro da janela e revalidação no reagendamento.

Não coberto localmente (exige staging/Supabase local com PostgREST e Stripe
Sandbox): concorrência entre duas conexões simultâneas, entrega real de
webhooks, checkout/portal. Ver `docs/STRIPE_TEST_MATRIX.md`.
