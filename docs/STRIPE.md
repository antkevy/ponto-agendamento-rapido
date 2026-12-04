# Stripe — Billing + Payments (Connect SaaS, direct charges)

Modelo escolhido: **SaaS Platform com Direct Charges**. O estabelecimento é
_merchant of record_ (conta Connect `configuration.merchant`); a Agendaí cobra
apenas uma **comissão fixa por fatura**, definida por estabelecimento em
`stripe_accounts.saas_application_fee_amount` (centavos).

O Asaas continua sendo usado apenas para a assinatura SaaS da plataforma
(`saas_*`). Os dois fluxos são independentes.

## 1. Banco

Aplicar **uma vez**, em ordem, no Supabase → SQL Editor (somente arquivos;
nada foi executado remotamente por esta revisão):

```
supabase/migrations/20261201000000_allowance_map_validator.sql
supabase/migrations/20261202000000_subscription_tables_additive.sql
supabase/migrations/20261202500000_booking_billing_dependencies.sql
supabase/migrations/20261203000000_book_subscription_additive.sql
supabase/migrations/20261204000000_lookup_client_subscriptions.sql
supabase/migrations/20261205000000_appointment_financial_privileges.sql
supabase/migrations/20261206000000_lookup_client_appointments_tenant.sql
supabase/migrations/20261207000000_subscription_entitlements_lifecycle.sql
supabase/migrations/20261208000000_client_appointment_rpcs_tenant.sql
supabase/migrations/20261209000000_refunds_and_disputes.sql
supabase/migrations/20261210000000_plan_change_pending.sql
supabase/migrations/20261211000000_lookup_client_benefits.sql
supabase/migrations/20261212000000_policy_acceptance.sql
```

Ordem obrigatória (cada uma depende da anterior): validador de allowance →
tabelas de assinatura → dependências de agendamento/planos → RPCs de
benefício/agendamento → RPC de consulta do cliente final. Todas são
**aditivas**: sem `DROP` de tabela, sem `DELETE`, sem `TRUNCATE` e sem
`CREATE OR REPLACE`; a única remoção é `DROP FUNCTION IF EXISTS` da assinatura
legada de 2 argumentos de `lookup_client_subscriptions` (sem dados), feita
de propósito para não deixar duas sobrecargas — com as duas, o PostgREST
responderia **PGRST203 (HTTP 300)** em chamadas antigas de `{_contact,_code}`
e o SQL direto falharia com 42725. Há uma única assinatura: a de 3 argumentos,
com `_professional_id DEFAULT NULL` (sem estabelecimento → lista vazia).

> **NÃO aplicar `20261126020000_stripe_billing_bootstrap.sql`.** Ela contém
> operações destrutivas (`DROP`/`DELETE`/`UPDATE` de histórico) e ficou apenas
> como referência do modelo. As cinco migrações acima cobrem os mesmos objetos
> de forma segura.

Pré-requisitos: as migrações antigas do repositório (políticas RLS, triggers
RBAC, `check_contact_rate_limit`, `lookup_client_appointments`, tabelas base
`planos`/`agendamentos`/`clientes`/`profissionais`) precisam estar aplicadas
antes. **Não aplicar `20260916000000_billing_and_payments.sql` nem o
bootstrap `20261126020000`**: as cinco acima cobrem os mesmos objetos de
forma segura e sem colidir.

**Estado real do remoto `sjxlludhozmojihuqxby` (verificado em leitura única
via catálogo, sem executar nenhuma migração):**

- PostgreSQL **17.11** (a cadeia usa `pg_input_is_valid`, exige PG ≥ 16 ✅);
- `schema_migrations`: só 10 versões Lovable (`20260728…202611251…`);
- `customer_subscriptions`, `subscription_periods`, `subscription_usage`,
  `plano_servicos`: **ausentes** (logo não há políticas/triggers legados que
  colidam com `CREATE POLICY`/`CREATE TRIGGER` da cadeia);
- nenhuma função da cadeia existe (`is_valid_allowance_map`,
  `normalize_booking_contact`, `enforce_*`, `get_subscription_benefits`,
  `book_with_subscription`, `lookup_client_subscriptions`) — também não existe
  a assinatura legada de 2 argumentos;
- `agendamentos` **sem** as colunas financeiras e `planos.periodicity`
  inexistente (o `src/integrations/supabase/types.ts` está desatualizado em
  relação ao remoto — não usá-lo como espelho do banco);
- dependências exigidas presentes: `check_contact_rate_limit`,
  `current_user_role`, `is_owner_of_professional`, `update_updated_at_column`,
  `clientes.access_code`, `profissionais.slug`.

Antes de aplicar em qualquer outro ambiente, rodar (somente leitura) o
checklist completo em `docs/stripe-pre-migration-diagnostics.sql` — em
particular: versão PG, colisão de políticas em `plano_servicos`, FK/CHECKs em
`agendamentos` e triggers `trg_rbac_*` de `plano_servicos`. Também dá para
conferir no remoto com
`select version from supabase_migrations.schema_migrations order by version`
e `git log -- supabase/migrations/`.

> Nenhum dado de cartão é salvo no Supabase. O cliente final é uma conta
> Accounts v2 com `configuration.customer`, escopada ao estabelecimento e
> referenciada em `customer_subscriptions.stripe_customer_account_id` — nunca
> um `customer` global em `clientes`.

## 2. Secrets do Worker (nunca no frontend)

```bash
npx wrangler secret put STRIPE_SECRET_KEY              # sk_test_... (teste primeiro)
npx wrangler secret put STRIPE_WEBHOOK_SECRET          # whsec_... do endpoint CONECTADO
npx wrangler secret put STRIPE_PLATFORM_WEBHOOK_SECRET # whsec_... do endpoint DA PLATAFORMA
```

Cada endpoint de webhook tem **um** signing secret. Usar o secret errado faz a
verificação falhar (400) — isso é intencional e impede misturar escopos.

Opcional: `APP_SITE_URL=https://agendai-br.lovable.app` para URLs canônicas de
retorno. `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já são necessários.
`/api/diagnostics` mostra apenas `true/false` para cada secret.

## 3. Webhooks — UM ENDPOINT POR ESCOPO

O Stripe permite **um escopo por endpoint**. Não existe "contas conectadas +
sua conta" no mesmo endpoint. Criar **dois** endpoints em Stripe → Developers
→ Webhooks:

### 3.1 Contas conectadas (pagamentos)

```
https://agendai-br.lovable.app/api/stripe/webhook
```

Escopo: **Contas conectadas**. Eventos:

- `checkout.session.completed`
- `invoice.created`, `invoice.paid`, `invoice.payment_failed`
- `customer.subscription.updated`, `customer.subscription.deleted`
- `payment_method.attached`, `payment_method.detached`

Secret: `STRIPE_WEBHOOK_SECRET`. É o único endpoint que processa pagamentos;
eventos que não trazem `event.account` são ignorados.

### 3.2 Conta da plataforma (Accounts v2 / portal)

```
https://agendai-br.lovable.app/api/stripe/platform-webhook
```

Escopo: **Sua conta**. Eventos:

- `v2.core.account.updated`
- `v2.core.account[configuration.merchant].capability_status_updated`
- `v2.core.account[configuration.customer].updated`
- `billing_portal.configuration.created`, `billing_portal.configuration.updated`
- `billing_portal.session.created`

Secret: `STRIPE_PLATFORM_WEBHOOK_SECRET`. Este endpoint apenas registra os
eventos em `webhook_events`; o estado completo é consultado sob demanda em
`/api/stripe/connect/status`. Nunca processa `invoice.*` ou `checkout.*`.

A assinatura é verificada com `constructEventAsync` (v1) ou
`parseEventNotificationAsync` (v2 thin events), sempre com o secret do respectivo
endpoint. Ambos estão fora do rate limiter global por IP (o Stripe dispara de
vários IPs). O claim de idempotência usa `INSERT ... ON CONFLICT DO NOTHING
RETURNING`, então somente uma entrega processa cada `event_id`. Evento ainda em
processamento por outra entrega responde **`500`** (não 200): com 200 o Stripe
encerraria as reentregas e, se o processo tivesse morrido, o evento ficaria preso
em `processing` para sempre. Falhas também respondem `500` para reenvio seguro;
duplicados processados respondem `200`.

## 4. Conta Connect

`POST /api/stripe/connect/start` cria a conta Accounts v2 com:

- `configuration.merchant` (card/boleto/pix) e `configuration.customer` para o
  cliente final;
- `defaults.responsibilities`: `fees_collector: "stripe"` e
  `losses_collector: "stripe"` — Stripe responde por taxas e saldo negativo;
- `dashboard: "full"` (compatível com essas responsibilities).

Não usar `transfer_data[destination]`, `on_behalf_of` ou
`application_fee_percent`: isso caracterizaria destination charges.

## 5. Comissão

- `invoice.created`: a comissão é limitada a `amount_due` e o valor efetivo é
  gravado como snapshot em `payment_transactions.application_fee_amount` com
  `status = pending`. A comissão zero **não** chama `invoices.update`.
- O valor aplicado vem do metadata da assinatura (`saas_application_fee_amount`,
  snapshot do checkout) com fallback para a configuração atual. Isso evita
  alterações entre checkout e fatura.
- `invoice.paid`: a transação é confirmada usando **o snapshot**, nunca a
  configuração atual do estabelecimento.
- Se o reprocessamento for necessário, o metadata `fee_applied` evita reaplicar
  a mesma comissão na fatura.

## 6. Fluxo (ambiente de teste)

1. **Estabelecimento**: `/app/configuracoes` → aba **Pagamentos** → _Conectar com
   Stripe_. O onboarding é hospedado pelo Stripe.
2. Após a conta ficar ativa, definir a comissão fixa (R$) na mesma aba.
3. **Planos**: `/app/servicos` → aba **Planos** → _Publicar planos_. Isso cria
   Product/Price na conta conectada e a configuração do Customer Portal.
4. **Cliente**: na página pública `/p/:slug`, selecionar um plano, preencher
   nome/WhatsApp e clicar em _Assinar plano com Stripe_ (Checkout hospedado).
5. **Retorno**: `?checkout=success&session_id=...` consulta o estado real no
   Stripe antes de mostrar confirmação. `?checkout=cancel` e `?portal=return`
   exibem mensagens neutras, sem afirmar pagamento aprovado.
6. **Gestão**: `/meus-agendamentos` → buscar por WhatsApp/e-mail + código de 6
   dígitos → _Gerenciar assinatura_ (Customer Portal com `customer_account`).

## Endpoints (somente Worker)

| Rota                                | Autenticação                           | Finalidade                                |
| ----------------------------------- | -------------------------------------- | ----------------------------------------- |
| `POST /api/stripe/connect/start`    | JWT do estabelecimento                 | cria conta Connect e link de onboarding   |
| `GET /api/stripe/connect/status`    | JWT                                    | status da conta e comissão                |
| `POST /api/stripe/connect/fee`      | JWT                                    | define comissão fixa em centavos          |
| `POST /api/stripe/plans/publish`    | JWT                                    | cria/atualiza Product/Price e portal      |
| `POST /api/stripe/checkout`         | origem + dados do cliente              | Checkout de assinatura                    |
| `GET /api/stripe/checkout-status`   | session_id + slug                      | estado real da assinatura após o retorno  |
| `POST /api/stripe/portal`           | origem + contato + código (rate limit) | sessão do Customer Portal                 |
| `POST /api/stripe/webhook`          | assinatura Stripe                      | eventos de contas conectadas (pagamentos) |
| `POST /api/stripe/platform-webhook` | assinatura Stripe                      | eventos da plataforma / Accounts v2       |
| `POST /api/subscriptions/benefits`  | origem + slug/contato/código           | benefícios confirmados pelo banco         |
| `POST /api/subscriptions/book`      | origem + Turnstile + código            | agendamento + consumo atômicos            |

## Benefícios no agendamento

- A página pública só exibe benefícios depois que `/api/subscriptions/benefits`
  valida WhatsApp/e-mail + código de acesso no banco. O navegador nunca envia
  `professional_id` nem decide sozinho se a assinatura é válida.
- Os serviços avulsos continuam selecionáveis normalmente; os serviços presentes
  em `plano_servicos` recebem o selo "Incluído em plano" e os cards de plano
  informam quantos serviços cada ciclo inclui.
- `/api/subscriptions/book` chama `public.book_with_subscription`, que valida
  tenant, assinatura, status, `cancel_at`/`canceled_at`, período/carência, o
  snapshot de `subscription_periods.allowances` e funcionário. O agendamento e o
  `subscription_usage` são gravados na mesma
  transação, com advisory locks por assinatura e por agenda para impedir consumo
  duplicado.
- O snapshot do serviço é gravado com `service_snapshot_price_cents = 0` e
  `beneficio_assinatura: true`; o fluxo avulso permanece inalterado.
- Checkouts simultâneos usam o mesmo `customer_subscriptions.id`: a criação da
  Account v2 e da Checkout Session enviam chaves de idempotência, e o vínculo da
  conta só é gravado por quem atualizar a linha com `stripe_customer_account_id IS NULL`.
  O campo `checkout_nonce` é compartilhado por cliques concorrentes e trocado
  apenas quando a sessão anterior expira ou é concluída, permitindo uma nova
  tentativa sem reaproveitar uma Checkout Session antiga.
- As duas RPCs são executáveis somente por `service_role`; não foram concedidas
  a `anon`/`authenticated`.

## Observações

### Segurança adicionada nesta revisão (auditoria §2–§5)

- **Campos financeiros de `agendamentos` protegidos no INSERT e no UPDATE**
  (`trg_enforce_appointment_financial_fields`, `BEFORE INSERT OR UPDATE`).
  `billing_source`, `covered_amount_cents`, `service_list_price_cents` e
  `customer_subscription_id` só mudam pelo caminho confiável
  (`agendai.subscription_booking`, marcado por `book_with_subscription`);
  fora dele o UPDATE é rejeitado com `42501`. Exceção única: `customer_subscription_id`
  pode ir para `NULL` (FK `ON DELETE SET NULL`), sem tocar nos demais campos.
  Reagendar/cancelar/editar agendamento sem mexer em finanças continua normal.
- **`lookup_client_subscriptions` exige contexto de estabelecimento**: sem
  `_professional_id` (ou com UUID inexistente) a RPC devolve lista vazia — não
  existe varredura global por contato+código. A credencial é verificada dentro
  do tenant, com `professional_id` igual em cliente → assinatura → plano.
  A assinatura legada de 2 argumentos (20260916000000) é **removida**
  (`DROP FUNCTION IF EXISTS`, sem dados): com as duas coexistindo, chamadas
  antigas de `{_contact,_code}` receberiam **PGRST203 (HTTP 300, ambiguidade)**
  em vez da lista vazia. Com uma única função, chamadas de 2 chaves resolvem
  nela via `DEFAULT NULL` e devolvem vazio.
  `EXECUTE` somente para `anon`/`authenticated`, `REVOKE` de `PUBLIC`.
  O frontend passa o estabelecimento resolvido do slug da página (`?pro=`);
  sem slug a aba de assinaturas não é exibida.
- **Customer Portal endurecido** (`POST /api/stripe/portal`): valida formato de
  assinatura/código/contato, confere assinatura + cliente do MESMO
  estabelecimento + `access_code` + contato (telefone ou e-mail normalizado)
  antes de criar a sessão; rate limit por IP **e por assinatura**
  (10 tentativas / 15 min); toda falha de credencial responde o MESMO erro
  genérico 403 (não revela se a assinatura existe).
- **`periodicity: 'custom'` nunca vira preço mensal**: `intervalFor` só
  aceita mensal/anual; a publicação de planos é **bloqueada com 400 e a lista
  de planos problemáticos** antes de criar Product/Price no Stripe, e o
  checkout também recusa plano com periodicidade não suportada. Preços e
  frequência de planos mensais/anuais não mudaram.

### Como rodar os testes

```bash
npm run lint && npm run typecheck && npm run build
npx playwright test                       # E2E local (mock de rotas, sem Supabase/Stripe reais)
npx playwright test tests/stripe-billing.spec.ts  # §2–§8: unit + estático, mocks only
```

`tests/stripe-billing.spec.ts` não toca banco nem Stripe: mocka o `fetch` do
Worker e valida portal (erros genéricos, rate limit), `intervalFor`,
proteção financeira/binding de tenant nas migrações, travas dos benefícios e
ordem assinatura→claim nos webhooks. Ver `docs/STRIPE_TEST_MATRIX.md` para o
que foi e o que **não** foi executado.

- `@stripe/connect-js` está instalado, mas o onboarding atual é o hospedado pelo
  Stripe (menor superfície de risco); embedded onboarding pode ser avaliado
  depois.
- Após commits do Lovable, conferir se esta migração e as anteriores estão
  realmente aplicadas no Supabase antes de considerar a integração pronta.
- Limitações que dependem da Stripe: combinação exata de capabilities
  (card/boleto/pix) e `dashboard: "full"` no Brasil; nomes finais dos eventos v2
  do Accounts; disponibilidade do Customer Portal para `customer_account`.
  Validar tudo primeiro em Sandbox.

## Snapshot contratado e ciclo (sem reconfigurar benefícios)

- `customer_subscriptions.contracted_allowances` (JSONB `{servico_uuid: quantidade}`) é
  capturado uma única vez no checkout (lendo `plano_servicos` naquele instante), gravado também
  no `subscription_data.metadata.contracted_allowances` da assinatura Stripe e, em seguida,
  imutável. O mesmo snapshot é copiado para `subscription_periods.allowances`.
- `get_subscription_benefits` e `book_with_subscription` leem **somente** o snapshot do período
  contratado. Editar `plano_servicos` depois não concede nem remove benefícios de ciclos já
  abertos; não há `COALESCE` para a configuração atual do plano.
- **Período ausente**: se não houver `subscription_periods` aberto cobrindo `now()`, a operação
  falha seguro. O webhook (`syncPeriod`) só cria o período com o snapshot contratado (linha
  local ou metadata imutável da Stripe); **não cria período a partir da `plano_servicos`
  atual**. Sem snapshot, não cria ciclo e não concede benefício.
- Períodos já criados são imutáveis (`ON CONFLICT DO NOTHING`, sem `UPDATE`).

## Agendamento com benefício (`book_with_subscription`)

Valida tenant, cliente (código + contato em conjunto), plano, status (`active`/`trialing`),
`usage_allowed`, `cancel_at`/`canceled_at`, período/carência, serviço ativo do tenant,
duração = `servicos.duration_minutes`, funcionário, **disponibilidade server-side**, e grava
`agendamentos` + `subscription_usage` na mesma transação com `pg_advisory_xact_lock`.
Espelha a reagendamento (`20260915000000_security_hardening.sql`):

- horário do negócio (`horarios`, fuso do estabelecimento), `bloqueios`, `disponibilidade_funcionario`,
  `bloqueios_funcionario`, sobreposição (`no_conflito_agendamentos`);
- se existir funcionário ativo habilitado para o serviço, `_employee_id` é **obrigatório**;
  `_employee_id NULL` não pode escapar da agenda/bloqueios do funcionário;
- limite por serviço contado sobre `subscription_usage` no período; funcionário inválido/agenda
  indisponível/conflito de horário abortam sem consumir;
- os triggers existentes de `agendamentos`/`clientes` permanecem (não são alterados).

Códigos de erro das RPCs → HTTP (sem expor detalhe interno):

| RPC / condição                             | HTTP | Mensagem ao usuário                        |
| ------------------------------------------ | ---- | ------------------------------------------ |
| `invalid_request`, dados malformados       | 400  | dados inválidos                            |
| `invalid_client`, contato/código           | 400  | contato ou código inválido                 |
| `subscription_not_found`                   | 404  | assinatura não encontrada                  |
| `subscription_unavailable`                 | 409  | vencida/cancelada/sem direito (não agenda) |
| `benefit_exhausted`, `benefit_unavailable` | 409  | limite/serviço não incluído                |
| `slot_conflict`, `schedule_unavailable`    | 409  | horário ocupado/bloqueado                  |
| `rate_limited`                             | 429  | muitas tentativas                          |
| erro interno / detalhe do banco            | 500  | indisponível (genérico)                    |

## RBAC de planos Stripe (`set_plan_stripe_ids`)

`public.set_plan_stripe_ids(...)` é `SECURITY DEFINER`, `search_path` fixo, executável **somente**
por `service_role`; valida tenant (`_professional_id` + `_plan_id`), valida IDs Stripe
(`prod_...`, `price_...`) e atualiza **somente** `stripe_product_id`, `stripe_price_id`,
`periodicity`. O Worker não grava `planos` direto. `trg_rbac_write_planos` continua exigindo
admin/editor em qualquer escrita pelo app; a liberação da sincronização é transaction-local,
só marcada por esta RPC e só no `UPDATE` desses campos — não enfraquece o RBAC.

## Legado `stripe_customer_id`

A migração antiga criava `stripe_customer_id`. Em vez de descartar, a migration renomeia (com
`DO` guardado por `information_schema`) para `legacy_stripe_customer_id` em `clientes` e
`customer_subscriptions`, **preservando** IDs de customers antigos para auditoria. O código novo
usa `stripe_customer_account_id` (Account v2 escopada ao estabelecimento). Sem uso no código,
não se perde dado.

## Contabilidade

Ver `docs/FATURAMENTO.md` ("Separação contábil"). `payment_transactions.kind='subscription'`
= receita recorrente; `kind='single'` = avulso; `application_fee_amount` = comissão fixa da
plataforma (inicial zero, snapshot em `subscription_data.metadata.saas_application_fee_amount`,
cap em `amount_due`, lido em `invoice.paid` do snapshot salvo em `invoice.created`). Atendimentos
cobertos por plano têm `service_snapshot_price_cents=0`, `billing_source='subscription'`,
`covered_amount_cents` informativo; nunca somam receita avulsa nem comissão da equipe; nada
altera registros históricos.

## Segunda revisão (2026-12-04): benefícios, cancelamentos e tolerância

Esta seção consolida a implementação da segunda revisão de segurança. Nada
foi aplicado em banco remoto; tudo foi validado em PostgreSQL 17 descartável.

### Modelo de benefícios (ledger, não saldo)

`subscription_usage` é o registro de utilização. Cada linha nasce
`reserved` (reserva atômica feita por `book_with_subscription` na mesma
transação do agendamento, sob advisory locks por assinatura e agenda) e passa
a:

| Estado     | Quando                                                |
| ---------- | ----------------------------------------------------- |
| `consumed` | atendimento concluído, no-show ou cancelamento tardio |
| `released` | cancelamento com antecedência ou pelo estabelecimento |

- As transições são `UPDATE ... WHERE status = 'reserved'`: idempotentes por
  construção (uma segunda tentativa não altera nada).
- O banco é a fonte da verdade; o frontend nunca calcula saldo.
- Reserva duplicada é impossível: `UNIQUE (subscription_id, period_id,
servico_id, appointment_id)` + locks + checagem de allowance na mesma
  transação.
- O histórico nunca é apagado: linhas `released`/`consumed` permanecem.

### Cancelamento e reagendamento

- **Cliente, com antecedência** (`>= professionals.cancellation_window_hours`,
  default 24): cancela e **libera** o crédito (`client_early_cancel`).
- **Cliente, tardio**: cancela e **consome** (`client_late_cancel`) por padrão;
  o estabelecimento pode configurar `late_cancel_policy = 'release'`.
- **No-show**: `agendamento_status` ganhou o valor `no_show`; consome por
  padrão (`no_show_policy` configurável).
- **Estabelecimento**: sempre **libera** (`establishment_cancel`).
- **Reagendamento**: não consome outro crédito; revalida o período (não pode
  sair da janela `period_end + grace_usage_days` do snapshot).
- As RPCs `client_cancel_appointment` e `client_reschedule_appointment`
  agora exigem `_professional_id` (o agendamento precisa pertencer a ele),
  normalizam o contato e foram testadas com dois estabelecimentos usando o
  mesmo telefone e o mesmo código.

### Tolerância (grace_usage_days)

- `customer_subscriptions.contracted_grace_usage_days` é congelado na
  contratação; `subscription_periods.grace_usage_days` é copiado do snapshot
  no insert do período. Mudanças posteriores no plano não afetam ciclos
  antigos.
- Reserva em período expirado (`now() > period_end + grace`) é recusada com
  `subscription_period_expired`; dentro da tolerância é permitida.
- Default recomendado: 0 dias; o estabelecimento configura.

### Assinatura, portal e planos

- O Customer Portal permite consultar pagamentos, atualizar forma de pagamento
  e **cancelar ao final do período** (`subscription_cancel.mode =
at_period_end`): a renovação é desmarcada, mas os benefícios já pagos seguem
  até o fim do período.
- A **troca de preço pelo portal está desabilitada** (`subscription_update`):
  alterar preço sem sincronizar plano/benefícios locais deixava o banco
  divergente. A mudança de plano fica para um fluxo controlado do Agendaí
  (upgrade com diferença calculada / downgrade na próxima renovação) — ainda
  **não implementado**.
- Cancelamento imediato, estorno e disputa exigem tratamento administrativo
  com registro de motivo/resultado (ver pendências).

### Segurança entre estabelecimentos

- `lookup_client_appointments`, `lookup_client_subscriptions`,
  `client_cancel_appointment` e `client_reschedule_appointment` exigem
  contexto de estabelecimento; sem ele retornam vazio/falso.
- A credencial (contato + código) é verificada dentro do tenant, com igualdade
  de `professional_id` em todas as junções.
- Campos financeiros de `agendamentos` têm **duas** camadas: revogação de
  privilégio de coluna para `anon`/`authenticated` e trigger que só aceita o
  marcador transacional quando o executor tem privilégios de dono da tabela
  (`pg_has_role`). Falsificar o GUC como `authenticated` não autoriza nada.

### Migrações (ordem)

1. `20261201000000_allowance_map_validator.sql`
2. `20261202000000_subscription_tables_additive.sql`
3. `20261202500000_booking_billing_dependencies.sql`
4. `20261203000000_book_subscription_additive.sql`
5. `20261204000000_lookup_client_subscriptions.sql`
6. `20261205000000_appointment_financial_privileges.sql`
7. `20261206000000_lookup_client_appointments_tenant.sql`
8. `20261207000000_subscription_entitlements_lifecycle.sql`
9. `20261208000000_client_appointment_rpcs_tenant.sql`
10. `20261209000000_refunds_and_disputes.sql`
11. `20261210000000_plan_change_pending.sql`
12. `20261211000000_lookup_client_benefits.sql`
13. `20261212000000_policy_acceptance.sql`

As migrações 2 e 3 também foram ajustadas para conviver com o schema legado
(as tabelas de `20260916000000` já existem): colunas via `ALTER TABLE ...
ADD COLUMN IF NOT EXISTS`, políticas e triggers idempotentes, e leitura de
`grace_usage_days` a partir do snapshot. A cadeia inteira foi aplicada em
PostgreSQL 17 local sem erros.

### Testes

- `npx playwright test` — suíte de mocks (sem banco/Stripe reais).
- `node tests/db/run.mjs` com `TEST_DATABASE_URL` local — testes SQL reais:
  isolamento entre tenants, falsificação do marcador financeiro, ciclo do
  ledger (reserva/consumo/liberação/idempotência), snapshot de tolerância,
  expiração e revalidação de reagendamento. Ver `tests/db/README.md`.
- **Não executado** neste ambiente: webhooks reais, checkout/portal reais,
  concorrência entre duas conexões, Stripe Sandbox. Ver
  `docs/STRIPE_TEST_MATRIX.md`.

### Estornos e disputas (§11)

- `subscription_refunds` registra cada estorno: estabelecimento, assinatura,
  pagamento original (`original_payment_intent`/`original_charge_id`), valor,
  moeda, motivo, id do Stripe, datas de solicitação/confirmação e estado
  (`requested → pending/succeeded/failed/canceled`). Idempotente pelo
  `stripe_refund_id` único.
- `billing_disputes` registra chargebacks (valor, pagamento, estado, prazo de
  evidência, resultado, conta conectada). Disputa aberta marca a assinatura com
  `billing_review_required` e segura novas utilizações até decisão
  administrativa; **nenhum agendamento ou histórico financeiro é apagado**.
- O estado vem sempre dos eventos confirmados do Stripe
  (`refund.created/updated`, `charge.refunded`, `charge.dispute.*`). Um estorno
  parcial é registrado sem reescrever o pagamento; o integral marca
  `payment_transactions.status = 'refunded'`.
- O ledger de benefícios nunca é alterado por estorno: consumo já realizado
  permanece no histórico.

### Troca de plano (§10)

- O Customer Portal não altera preço (`subscription_update` desabilitado);
  cancelamento é ao final do período.
- `POST /api/stripe/plan-change` (contato + código): valida o plano destino no
  mesmo estabelecimento, atualiza o **Stripe primeiro** (`proration_behavior:
none`) e só então grava `pending_plan_id`/`pending_plan_effective_at` +
  `subscription_plan_changes`.
- No início do novo ciclo, `syncPeriod` aplica o snapshot do plano pendente
  **somente se o preço vivo no Stripe conferir**; caso contrário, mantém o
  contrato atual e tenta na próxima sincronização. O período corrente nunca é
  reescrito.

### Tela do cliente e configurações (§13/§14)

- `lookup_client_benefits` (tenant-bound, contato+código, rate limit) devolve
  por serviço do ciclo: quantidade, usado, reservado e disponível. A tela
  "Minhas assinaturas" mostra esses números e avisos de esgotado, pagamento
  pendente e assinatura encerrada.
- Aba **Regras** em `/app/configuracoes`: prazo de cancelamento, política de
  cancelamento tardio, política de no-show, tolerância de pagamento (dias) e
  tolerância de utilização por plano. Mudanças não afetam contratos existentes
  (snapshots).
- A política de cancelamento é exibida no fluxo de agendamento público antes da
  confirmação (ver `p.$slug`); o aceite fica registrado pelo próprio agendamento
  (data/hora e código de acesso).

### Pendências desta frente

- Upgrade com cobrança proporcional imediata (hoje a troca é sempre agendada
  para a próxima renovação; `proration_behavior = none`).
- Tela administrativa de disputas/estornos (as tabelas e o webhook existem;
  falta a UI do estabelecimento).
- Histórico detalhado de utilização na tela do cliente (mostra o resumo do
  ciclo; o ledger completo ainda não é exposto).
- Homologação em Supabase local e Stripe Sandbox (não executada aqui).
