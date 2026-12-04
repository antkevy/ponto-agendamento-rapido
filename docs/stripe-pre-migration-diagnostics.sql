-- ============================================================================
-- DIAGNÓSTICO PRÉ-MIGRATION (SOMENTE LEITURA) — Stripe Billing Bootstrap
-- ============================================================================
-- Alvo: supabase/migrations/20261126020000_stripe_billing_bootstrap.sql
--
-- REGRAS:
--   * Somente SELECT / consultas de catálogo (pg_catalog, information_schema).
--   * Nenhuma escrita, nenhum CREATE/DROP/ALTER, nenhum COMMIT, nenhuma DDL,
--     nenhum GRANT/REVOKE, nenhum DO, nenhum CALL.
--   * `check_contact_rate_limit` NÃO é executada; apenas lida via
--     pg_get_functiondef. Ela escreve em public.public_contact_attempts quando
--     chamada por outras funções, mas não é chamada aqui.
--   * Não exige e não lê secrets. Não lista IDs Stripe nem dados pessoais.
--   * Não assume que supabase_migrations.schema_migrations == estado real.
--
-- ORDEM: blocos incondicionais primeiro. Blocos `CONDICIONAL` só depois que o
-- bloco `PRECONDIÇÃO` indicar tabela + colunas necessárias. Não executar em
-- uma única transação com UNION contra objetos ainda não confirmados.
-- ============================================================================


-- ============================================================================
-- BLOCK A0a — INCONDICIONAL — Banco, versão, schema_migrations
-- ============================================================================
SELECT current_database() AS db, current_schema() AS schema, version() AS pg_version;
SELECT current_user AS role, session_user AS session_role;
SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_schema_migrations;
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema='supabase_migrations' AND table_name='schema_migrations'
ORDER BY ordinal_position;
-- SEND BACK: db, schema, pg_version, role, session_role, has_schema_migrations,
--           colunas de schema_migrations.


-- ============================================================================
-- BLOCK A0b — CONDICIONAL em A0a.has_schema_migrations=true
-- Histórico de migrations consultado UMA VEZ. Compare separadamente com os
-- arquivos locais em supabase/migrations/*.sql. Não duplicar consulta remota.
-- ============================================================================
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;

SELECT EXISTS (
  SELECT 1 FROM supabase_migrations.schema_migrations
  WHERE split_part(version::text, '_', 1) = '20261126020000'
) AS target_already_applied;
-- SEND BACK: lista `version` + `target_already_applied`.
-- NÃO presuma schema_migrations == estado real. Objetos manuais precisam A1/A2.


-- ============================================================================
-- BLOCK A1 — INCONDICIONAL — Tabelas exigidas (to_regclass só p/ tabelas)
-- ============================================================================
WITH need(t) AS (VALUES
  ('profissionais'),('servicos'),('funcionarios'),('servicos_funcionario'),
  ('horarios'),('bloqueios'),('bloqueios_funcionario'),('disponibilidade_funcionario'),
  ('agendamentos'),('clientes'),('planos'),('plano_servicos'),
  ('saas_plans'),('saas_subscriptions'),('saas_payments'),('stripe_accounts'),
  ('customer_subscriptions'),('subscription_periods'),('subscription_usage'),
  ('payment_transactions'),('webhook_events'),('public_contact_attempts'),
  ('user_security'),('team_members')
)
SELECT n.t, (to_regclass('public.' || n.t) IS NOT NULL) AS existe
FROM need n
ORDER BY n.t;
-- `funcionarios` aparece UMA vez. `commission_percent` NÃO é tabela.
-- SEND BACK: `existe=false`.


-- ============================================================================
-- BLOCK A1-commission — CONDICIONAL em A1.existe.funcionarios=true
-- `commission_percent` é COLUNA de funcionarios, verificada por
-- information_schema.columns, não to_regclass.
-- ============================================================================
SELECT EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='funcionarios'
    AND column_name='commission_percent'
) AS commission_percent_existe;
-- SEND BACK: commission_percent_existe. Não afeta esta migration Stripe;
-- app.faturamento tem fallback, mas não verificar ausência como se fosse tabela.


-- ============================================================================
-- BLOCK A1b-tables — INCONDICIONAL — Tabelas que a migration cria
-- `to_regclass` SOMENTE para relações (tabelas). Se `existe=true`, verificar
-- que não é objeto de outro tipo e que schema/names não conflitam.
-- ============================================================================
WITH obj(name) AS (VALUES
  ('customer_subscriptions'),('subscription_periods'),('subscription_usage'),
  ('payment_transactions'),('webhook_events'),('saas_plans'),
  ('saas_subscriptions'),('saas_payments'),('stripe_accounts'),('plano_servicos')
)
SELECT name, (to_regclass('public.' || name) IS NOT NULL) AS tabela_existe
FROM obj ORDER BY name;
-- SEND BACK: tabela_existe + tipo real via A3 pg_class.relkind.


-- ============================================================================
-- BLOCK A1b-indexes-views — INCONDICIONAL — Índices/views que a migration cria
-- `to_regclass` SOMENTE para relações (índices e views). Não misturar com
-- funções/triggers/colunas.
-- ============================================================================
WITH obj(name, kind) AS (VALUES
  ('uq_webhook_events_provider_event','index'),('uq_payment_transactions_provider_payment','index'),
  ('uq_customer_subscriptions_tuple','index'),('idx_agendamentos_customer_subscription','index'),
  ('idx_agendamentos_billing_source','index'),('idx_payment_transactions_professional','index'),
  ('idx_payment_transactions_sub_type','index'),('booking_revenue_split','view'),('payment_revenue_split','view')
)
SELECT name, kind, (to_regclass('public.' || name) IS NOT NULL) AS objeto_existe
FROM obj ORDER BY kind, name;
-- SEND BACK: objeto_existe. `CREATE UNIQUE INDEX IF NOT EXISTS` não conserta
-- duplicados; `CREATE OR REPLACE VIEW` pode falhar se view incompatível.


-- ============================================================================
-- BLOCK A1b-functions — INCONDICIONAL — Funções: `to_regprocedure`, assinatura
-- ============================================================================
WITH need(sig) AS (VALUES
  ('public.set_plan_stripe_ids(uuid,uuid,text,text,text)'),
  ('public.lookup_client_subscriptions(text,text,uuid)'),
  ('public.get_subscription_benefits(uuid,text,text)'),
  ('public.book_with_subscription(uuid,uuid,text,text,uuid,uuid,timestamptz,timestamptz,text,text,text,text)'),
  ('public.normalize_booking_contact(text)'),
  ('public.require_plan_stripe_sync_or_editor()'),
  ('public.require_editor_role()'),
  ('public.require_admin_role()'),
  ('public.current_user_role()'),
  ('public.update_updated_at_column()'),
  ('public.check_contact_rate_limit(text,text,integer,interval)'),
  ('pg_catalog.hashtext(text)'),
  ('public.is_owner_of_professional(uuid)'),
  ('public.enforce_appointment_access_code()'),
  ('public.enforce_client_access_code()'),
  ('public.generate_access_code()'),
  ('public.auto_link_client()'),
  ('public.prevent_booking_abuse()'),
  ('public.rate_limit_public_booking()')
)
SELECT n.sig, (to_regprocedure(n.sig) IS NOT NULL) AS existe
FROM need n ORDER BY n.sig;
-- SEND BACK: `existe=false`, especialmente current_user_role/require_*.
-- `to_regclass` NÃO verifica função.


-- ============================================================================
-- BLOCK A1b-triggers — CONDICIONAL em A1 (tabela existe); usa pg_trigger
-- ============================================================================
SELECT t.tgname, c.relname AS tabela, t.tgenabled,
       p.proname AS funcao, pg_get_triggerdef(t.oid) AS definicao
FROM pg_trigger t
JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace ns ON ns.oid=c.relnamespace
JOIN pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND ns.nspname='public' AND t.tgname LIKE 'trg_%'
ORDER BY c.relname, t.tgname;
-- SEND BACK: output. `to_regclass` NÃO verifica trigger.


-- ============================================================================
-- BLOCK A1b-columns — CONDICIONAL em A1 (tabela existe); usa information_schema
-- ============================================================================
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='public'
ORDER BY table_name, ordinal_position;
-- SEND BACK: output. `to_regclass` NÃO verifica coluna.


-- ============================================================================
-- BLOCK A2 — INCONDICIONAL — Colunas (information_schema, não referencia dados)
-- ============================================================================
SELECT c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable, c.column_default
FROM information_schema.columns c
WHERE c.table_schema='public'
ORDER BY c.table_name, c.ordinal_position;
-- SEND BACK: output. Nada aqui consulta tabela; seguro sem confirmar A1.


-- ============================================================================
-- BLOCK A2-essential — INCONDICIONAL — Colunas essenciais `existe=false`...
-- ============================================================================
WITH need(tbl, col) AS (VALUES
  ('profissionais','id'),('profissionais','user_id'),('profissionais','slug'),
  ('profissionais','business_name'),('profissionais','timezone'),
  ('servicos','id'),('servicos','professional_id'),('servicos','name'),
  ('servicos','is_active'),('servicos','duration_minutes'),('servicos','price_cents'),
  ('funcionarios','id'),('funcionarios','professional_id'),('funcionarios','is_active'),
  ('servicos_funcionario','employee_id'),('servicos_funcionario','service_id'),
  ('horarios','professional_id'),('horarios','weekday'),('horarios','start_time'),('horarios','end_time'),
  ('bloqueios','professional_id'),('bloqueios','starts_at'),('bloqueios','ends_at'),
  ('bloqueios_funcionario','employee_id'),('bloqueios_funcionario','starts_at'),('bloqueios_funcionario','ends_at'),
  ('disponibilidade_funcionario','employee_id'),('disponibilidade_funcionario','weekday'),
  ('disponibilidade_funcionario','start_time'),('disponibilidade_funcionario','end_time'),
  ('agendamentos','id'),('agendamentos','professional_id'),('agendamentos','service_id'),
  ('agendamentos','employee_id'),('agendamentos','starts_at'),('agendamentos','ends_at'),
  ('agendamentos','client_name'),('agendamentos','client_phone'),('agendamentos','client_email'),
  ('agendamentos','notes'),('agendamentos','status'),('agendamentos','service_snapshot_name'),
  ('agendamentos','service_snapshot_price_cents'),('agendamentos','itens_snapshot'),
  ('agendamentos','access_code'),('agendamentos','created_at'),('agendamentos','updated_at'),
  ('public_contact_attempts','contact'),('public_contact_attempts','op'),('public_contact_attempts','created_at'),
  ('clientes','id'),('clientes','professional_id'),('clientes','name'),('clientes','phone'),
  ('clientes','email'),('clientes','access_code'),
  ('planos','id'),('planos','professional_id'),('planos','name'),('planos','description'),
  ('planos','price_cents'),('planos','image_url'),('planos','is_active'),('planos','created_at'),
  ('plano_servicos','plan_id'),('plano_servicos','servico_id'),('plano_servicos','quantidade'),
  ('saas_plans','id'),('saas_plans','is_active'),
  ('customer_subscriptions','id'),('customer_subscriptions','professional_id'),
  ('customer_subscriptions','client_id'),('customer_subscriptions','plan_id'),
  ('customer_subscriptions','status'),('customer_subscriptions','current_period_start'),
  ('customer_subscriptions','current_period_end'),('customer_subscriptions','cancel_at'),
  ('customer_subscriptions','canceled_at'),('customer_subscriptions','usage_allowed'),
  ('customer_subscriptions','stripe_subscription_id'),('customer_subscriptions','created_at'),
  ('customer_subscriptions','updated_at'),
  ('subscription_periods','subscription_id'),('subscription_periods','period_start'),
  ('subscription_periods','period_end'),('subscription_periods','allowances'),('subscription_periods','status'),
  ('subscription_usage','subscription_id'),('subscription_usage','period_id'),
  ('subscription_usage','servico_id'),('subscription_usage','appointment_id'),('subscription_usage','quantity'),
  ('payment_transactions','provider'),('payment_transactions','provider_payment_id'),
  ('payment_transactions','professional_id'),('payment_transactions','subscription_type'),
  ('payment_transactions','subscription_id'),('payment_transactions','amount_cents'),
  ('payment_transactions','currency'),('payment_transactions','status'),('payment_transactions','kind'),
  ('webhook_events','provider'),('webhook_events','event_id'),('webhook_events','type'),
  ('webhook_events','payload'),('webhook_events','status'),('webhook_events','attempts'),
  ('webhook_events','created_at'),
  -- funcionarios.commission_percent é coluna (migration separada 20261126000000)
  ('funcionarios','commission_percent')
)
SELECT n.tbl, n.col,
  EXISTS (SELECT 1 FROM information_schema.columns c
          WHERE c.table_schema='public' AND c.table_name=n.tbl AND c.column_name=n.col) AS existe
FROM need n ORDER BY n.tbl, n.col;
-- SEND BACK: `existe=false`. `commission_percent` aqui é coluna, não tabela.


-- ============================================================================
-- BLOCK A2-stripe-legado — INCONDICIONAL catalogo; dados em C após confirmar
-- ============================================================================
SELECT c.table_name, c.column_name, c.is_nullable, c.data_type
FROM information_schema.columns c
WHERE c.table_schema='public' AND (
  (c.table_name='clientes' AND c.column_name IN ('stripe_customer_id','legacy_stripe_customer_id'))
  OR (c.table_name='customer_subscriptions' AND c.column_name IN
      ('stripe_customer_id','legacy_stripe_customer_id','stripe_customer_account_id',
       'stripe_checkout_session_id','checkout_nonce','contracted_allowances','stripe_subscription_id'))
  OR (c.table_name='planos' AND c.column_name IN
      ('stripe_product_id','stripe_price_id','periodicity','grace_usage_days','requires_account'))
  OR (c.table_name='agendamentos' AND c.column_name IN
      ('customer_subscription_id','billing_source','service_list_price_cents','covered_amount_cents'))
  OR (c.table_name='payment_transactions' AND c.column_name IN ('application_fee_amount'))
  OR (c.table_name='stripe_accounts' AND c.column_name IN ('saas_application_fee_amount'))
  OR (c.table_name='saas_plans' AND c.column_name IN ('is_active'))
) ORDER BY c.table_name, c.column_name;
-- SEND BACK: output. Bloco C só depois desta confirmação.


-- ============================================================================
-- BLOCK A3 — INCONDICIONAL catalogo; constraints/PK/UNIQUE/FK/NOT NULL/CHECK
-- ============================================================================
SELECT c.relkind, ns.nspname AS schema, c.relname AS tabela
FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
WHERE ns.nspname='public' AND c.relkind IN ('r','p','v','m','i','S','f')
ORDER BY c.relkind, c.relname;

SELECT con.oid, con.conrelid, con.conname, con.contype, con.condeferrable, con.condeferred,
       con.convalidated, con.confrelid, con.confupdtype, con.confdeltype,
       con.conkey, con.confkey, pg_get_constraintdef(con.oid) AS definicao,
       CASE WHEN con.conrelid=0 THEN NULL ELSE con.conrelid::regclass::text END AS tabela,
       CASE WHEN con.confrelid=0 THEN NULL ELSE con.confrelid::regclass::text END AS referencia
FROM pg_constraint con
JOIN pg_namespace n ON n.oid=con.connamespace
WHERE n.nspname='public'
ORDER BY con.conrelid, con.conname;
-- contype: p=PK, u=UNIQUE, f=FK, c=CHECK, x=EXCLUSION, n=NOT NULL.
-- NOT NULL também via information_schema.columns.is_nullable.
-- SEND BACK: output. Compatibilidade PG/Supabase: pg_get_constraintdef, regclass
-- guardado com conrelid<>0/confrelid<>0.


-- ============================================================================
-- BLOCK A3-appointment-status — INCONDICIONAL catalogo
-- ============================================================================
SELECT e.enumlabel AS status
FROM pg_type t
JOIN pg_enum e ON e.enumtypid=t.oid
JOIN pg_namespace n ON n.oid=t.typnamespace
WHERE n.nspname='public' AND t.typname='appointment_status'
ORDER BY e.enumsortorder;
-- SEND BACK: output. Tabela pode existir sem enum? verificar agendamentos.status.


-- ============================================================================
-- BLOCK A4 — INCONDICIONAL catalogo; funções + permissões
-- ============================================================================
SELECT n.nspname AS schema, p.proname, pg_get_function_identity_arguments(p.oid) AS identity_args,
       pg_get_function_arguments(p.oid) AS args, pg_get_function_result(p.oid) AS retorno,
       p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proconfig, p.proacl,
       p.pronamespace::regnamespace::text AS ns, p.pronamespace::regnamespace::text AS schema_owner_ns
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE p.proname IN (
 'check_contact_rate_limit','require_editor_role','require_admin_role','current_user_role',
 'update_updated_at_column','rate_limit_public_booking','prevent_booking_abuse',
 'enforce_appointment_access_code','enforce_client_access_code','generate_access_code','auto_link_client',
 'lookup_client_subscriptions','get_subscription_benefits','book_with_subscription','set_plan_stripe_ids',
 'normalize_booking_contact','require_plan_stripe_sync_or_editor','is_owner_of_professional'
) ORDER BY p.proname, identity_args;
-- SEND BACK: identity_args,args,retorno,prosecdef,proconfig,proacl. `prosecdef`.
-- `REVOKE PUBLIC` + `GRANT`; service_role; `proacl IS NULL`=PUBLIC default.


-- ============================================================================
-- BLOCK A4b — CONDICIONAL em `to_regprocedure check_contact_rate_limit`=true
-- ============================================================================
SELECT pg_get_functiondef(p.oid) AS check_contact_rate_limit_def
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname='check_contact_rate_limit'
ORDER BY 1;
-- SEND BACK: definition. NOT executed. Confirma `public_contact_attempts`.


-- ============================================================================
-- BLOCK A5 — INCONDICIONAL catalogo; RLS + policies + grants
-- ============================================================================
SELECT c.relname AS tabela, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname IN
 ('agendamentos','clientes','planos','plano_servicos','saas_plans','webhook_events',
  'customer_subscriptions','subscription_periods','subscription_usage','payment_transactions',
  'stripe_accounts','public_contact_attempts','profissionais','funcionarios','servicos','horarios','bloqueios')
ORDER BY c.relname;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname='public'
ORDER BY tablename, policyname;

SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants WHERE table_schema='public'
ORDER BY table_name, grantee, privilege_type;

SELECT rolname FROM pg_roles
WHERE rolname IN ('anon','authenticated','service_role','supabase_auth_admin','postgres')
ORDER BY rolname;
-- SEND BACK: output. `qual`,`with_check`. Conflitos public read/owner/service_role.
-- webhook_events só service_role; public_contact_attempts não anon/authenticated.


-- ============================================================================
-- BLOCK A6 — INCONDICIONAL catalogo; Índices RELEVANTES (não todas bases)
-- ============================================================================
WITH relevant(table_name) AS (VALUES
  ('agendamentos'),('clientes'),('planos'),('plano_servicos'),('saas_plans'),('webhook_events'),
  ('customer_subscriptions'),('subscription_periods'),('subscription_usage'),('payment_transactions'),
  ('public_contact_attempts'),('profissionais'),('funcionarios'),('servicos'),('horarios'),('bloqueios'),
  ('bloqueios_funcionario'),('disponibilidade_funcionario'),('servicos_funcionario')
)
SELECT pi.schemaname, pi.tablename, pi.indexname, pi.indexdef
FROM pg_indexes pi
JOIN relevant r ON r.table_name = pi.tablename
WHERE pi.schemaname='public'
ORDER BY pi.tablename, pi.indexname;
-- SEND BACK: output. `uq_*`, `no_conflito`, UNIQUE, PRIMARY KEY, partial WHERE.


-- ============================================================================
-- BLOCK M3 — INCONDICIONAL (não reconsulta schema_migrations)
-- Lista local snapshot (supabase/migrations). Compare com A0b. Não há SQL
-- contra arquivos locais. `hardening_consolidado.sql` não versionada.
-- ============================================================================
WITH local(version, name) AS (VALUES
  ('20260728040801','1ddbb885-5bcd-4bdf-9478-5a8c97f51d38'),
  ('20260728042930','5af2091e-1b5d-4f99-b73f-3736ac608db4'),
  ('20260728043554','9408b68a-d462-483e-99d6-d359ecf65b14'),
  ('20260728051613','a4677736-5cc7-4380-9a70-5edef2464518'),
  ('20260728052909','25da1f85-d4d6-4abe-b6b6-0c595681772a'),
  ('20260728205255','a31ac1e8-063b-4da1-b106-b7a96807fa61'),
  ('20260728205500','add_service_image'),('20260728205800','add_lat_lng'),('20260728210300','add_msg_templates'),
  ('20260729220000','rename_tables_pt'),('20260729230000','create_clientes'),('20260729231000','backfill_clientes'),
  ('20260729232000','create_planos'),('20260803000000','harden_public_booking'),
  ('20260803010000','restrict_profissionais_public_columns'),('20260803020000','harden_public_rpcs'),
  ('20260803100000','add_professional_theme_colors'),('20260804000000','client_cancel_reschedule_policy'),
  ('20260804010000','auth_event_log'),('20260804020000','ddi_phone_lookup'),
  ('20260804130000','backfill_clientes_existentes'),('20260804140000','create_produtos'),
  ('20260806000000','security_core'),('20260806010000','backfill_and_harden'),('20260806100000','make_brand_assets_public'),
  ('20260807031157','8ef97896-60b0-43f4-bbc3-16024d98c3b4'),('20260808010000','add_itens_snapshot'),
  ('20260915000000','security_hardening'),('20260915010000','fix_profissionais_rls_policies'),
  ('20260916000000','billing_and_payments'),('20261125000000','critical_security_fixes'),
  ('20261125010000','scale_indexes'),('20261125120000','security_advisor_fixes'),
  ('20261125130000','security_advisor_fixes_v2'),('20261125140000','remove_password_expiry'),
  ('20261125185315','70c34593-2564-407f-a805-bc9e21e95f42'),('20261125212445','6b75bb5e-a578-4bf5-85e9-5db1c5e1895b'),
  ('20261126000000','employee_commission'),('20261126010000','busy_slots_public_guard'),
  ('20261126020000','stripe_billing_bootstrap')
)
SELECT version, name FROM local ORDER BY version;
-- SEND BACK: nada remoto; compare esta lista com `supabase/migrations` + A0b.
-- `schema_migrations` NÃO é consultado novamente. Alterações manuais exigem A1/A2/A3/A4/A5/A6.


-- ============================================================================
-- BLOCK B0 — PRECONDIÇÃO `payment_transactions`; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.payment_transactions') IS NOT NULL AS tabela_existe;
SELECT table_name,column_name,data_type,is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name='payment_transactions'
  AND column_name IN ('provider','provider_payment_id','professional_id','subscription_type','subscription_id',
                      'amount_cents','currency','status','kind','metadata','application_fee_amount','created_at')
ORDER BY column_name;
-- SEND BACK: output. B1 CONDICIONAL só se tabela+colunas necessárias existem.


-- ============================================================================
-- BLOCK B1 — CONDICIONAL em B0 `payment_transactions` + cols
-- `payment_transactions(provider, provider_payment_id)` vazios/nulos/duplicados
-- NULL contado SEPARADAMENTE; NOT IN protegido com IS NOT NULL; nada excluído.
-- ============================================================================
SELECT count(*) AS total,
       count(*) FILTER (WHERE provider_payment_id IS NULL) AS nulos,
       count(*) FILTER (WHERE provider_payment_id IS NOT NULL AND btrim(provider_payment_id)='') AS vazios_string,
       count(*) FILTER (WHERE provider_payment_id IS NOT NULL AND provider_payment_id<>btrim(provider_payment_id)) AS com_espacos,
       count(*) FILTER (WHERE provider_payment_id IS NOT NULL AND btrim(provider_payment_id)<>'') AS preenchidos,
       count(*) FILTER (WHERE amount_cents<0) AS amount_cents_negativo
FROM public.payment_transactions;

SELECT count(*) AS grupos_duplicados, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT provider, provider_payment_id, count(*) AS n FROM public.payment_transactions
      WHERE provider_payment_id IS NOT NULL AND btrim(provider_payment_id)<>''
      GROUP BY provider, provider_payment_id HAVING count(*)>1) d;

SELECT count(*) AS grupos_duplicados_apos_normalizacao, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT provider,
             CASE WHEN btrim(provider_payment_id)='' THEN NULL ELSE btrim(provider_payment_id) END AS ppid,
             count(*) AS n
      FROM public.payment_transactions
      WHERE CASE WHEN btrim(provider_payment_id)='' THEN NULL ELSE btrim(provider_payment_id) END IS NOT NULL
      GROUP BY provider, ppid HAVING count(*)>1) d;

SELECT provider, count(*) AS total,
       count(*) FILTER (WHERE provider_payment_id IS NULL OR btrim(provider_payment_id)='') AS sem_id
FROM public.payment_transactions GROUP BY provider ORDER BY provider;

SELECT count(*) FILTER (WHERE provider IS NULL) AS provider_null,
       count(*) FILTER (WHERE provider IS NOT NULL AND provider NOT IN ('asaas','stripe')) AS provider_invalido
FROM public.payment_transactions;
SELECT count(*) FILTER (WHERE kind IS NULL) AS kind_null,
       count(*) FILTER (WHERE kind IS NOT NULL AND kind NOT IN ('subscription','single')) AS kind_invalido
FROM public.payment_transactions;
SELECT count(*) FILTER (WHERE subscription_type IS NULL) AS subscription_type_null,
       count(*) FILTER (WHERE subscription_type IS NOT NULL AND subscription_type NOT IN ('saas','customer')) AS subscription_type_invalido
FROM public.payment_transactions;
SELECT count(*) FILTER (WHERE status IS NULL) AS status_null,
       count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('pending','confirmed','overdue','refunded','cancelled')) AS status_invalido
FROM public.payment_transactions;
-- SEND BACK: all counts + B0 + indexes/constraints A3/A6.
-- Migration normaliza `btrim`, vazio->NULL, `DROP INDEX` ordenado, `dupes`,
-- WARNING + CREATE INDEX comum; `uq_payment_transactions_provider_payment`.
-- `NULL`s ignorados no índice parcial. Não exclui linhas.


-- ============================================================================
-- BLOCK B2a — PRECONDIÇÃO `webhook_events`; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.webhook_events') IS NOT NULL AS tabela_existe;
SELECT column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='webhook_events'
  AND column_name IN ('id','provider','event_id','type','payload','status','attempts','last_error','processed_at','created_at')
ORDER BY column_name;


-- ============================================================================
-- BLOCK B2b — CONDICIONAL em B2a; `webhook_events` idempotência
-- ============================================================================
SELECT count(*) AS grupos_duplicados, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT provider, event_id, count(*) AS n FROM public.webhook_events GROUP BY provider, event_id HAVING count(*)>1) d;
SELECT count(*) FILTER (WHERE provider IS NULL) AS provider_null,
       count(*) FILTER (WHERE provider IS NOT NULL AND provider NOT IN ('asaas','stripe')) AS provider_invalido,
       count(*) FILTER (WHERE event_id IS NULL OR btrim(event_id)='') AS event_id_null_vazio
FROM public.webhook_events;
SELECT pg_get_serial_sequence('public.webhook_events','id') AS id_sequence;
SELECT to_regclass('public.webhook_events_id_seq') IS NOT NULL AS webhook_events_id_seq_existe;
-- `pg_get_serial_sequence` seguro se `id` ausente? confirmar B2a. `NOT IN` protegido.
-- SEND BACK: output + A3/A6 `uq_webhook_events_provider_event`.


-- ============================================================================
-- BLOCK C0 — PRECONDIÇÃO Stripe legado; INCONDICIONAL catalogo (não lista IDs)
-- ============================================================================
SELECT table_name,column_name FROM information_schema.columns
WHERE table_schema='public' AND column_name IN
 ('stripe_customer_id','legacy_stripe_customer_id','stripe_customer_account_id','stripe_subscription_id')
ORDER BY table_name, column_name;
SELECT to_regclass('public.clientes') IS NOT NULL AS clientes_existe,
       to_regclass('public.customer_subscriptions') IS NOT NULL AS customer_subscriptions_existe;


-- ============================================================================
-- BLOCK C1a — CONDICIONAL `clientes` + `clientes.stripe_customer_id` existe
-- ============================================================================
SELECT count(*) AS total,
       count(*) FILTER (WHERE stripe_customer_id IS NOT NULL AND btrim(stripe_customer_id)<>'') AS preenchidos,
       count(*) FILTER (WHERE stripe_customer_id IS NULL OR btrim(stripe_customer_id)='') AS nulos_ou_vazios
FROM public.clientes;
SELECT count(*) AS grupos_duplicados, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT professional_id, count(*) AS n FROM public.clientes
      WHERE stripe_customer_id IS NOT NULL AND btrim(stripe_customer_id)<>''
      GROUP BY professional_id, stripe_customer_id HAVING count(*)>1) d;


-- ============================================================================
-- BLOCK C1b — CONDICIONAL `customer_subscriptions` + `.stripe_customer_id`
-- ============================================================================
SELECT count(*) AS total,
       count(*) FILTER (WHERE stripe_customer_id IS NOT NULL AND btrim(stripe_customer_id)<>'') AS preenchidos,
       count(*) FILTER (WHERE stripe_customer_id IS NULL OR btrim(stripe_customer_id)='') AS nulos_ou_vazios
FROM public.customer_subscriptions;
SELECT count(*) AS grupos_duplicados, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT professional_id, count(*) AS n FROM public.customer_subscriptions
      WHERE stripe_customer_id IS NOT NULL AND btrim(stripe_customer_id)<>''
      GROUP BY professional_id, stripe_customer_id HAVING count(*)>1) d;


-- ============================================================================
-- BLOCK C1c — CONDICIONAL `customer_subscriptions` + `.stripe_customer_account_id`
-- ============================================================================
SELECT count(*) AS total,
       count(*) FILTER (WHERE stripe_customer_account_id IS NOT NULL AND btrim(stripe_customer_account_id)<>'') AS preenchidos,
       count(*) FILTER (WHERE stripe_customer_account_id IS NULL OR btrim(stripe_customer_account_id)='') AS nulos_ou_vazios
FROM public.customer_subscriptions;
SELECT count(*) AS grupos_duplicados, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT professional_id, count(*) AS n FROM public.customer_subscriptions
      WHERE stripe_customer_account_id IS NOT NULL AND btrim(stripe_customer_account_id)<>''
      GROUP BY professional_id, stripe_customer_account_id HAVING count(*)>1) d;


-- ============================================================================
-- BLOCK C1d — CONDICIONAL `customer_subscriptions` + `.stripe_subscription_id`
-- ============================================================================
SELECT count(*) AS grupos_duplicados_stripe_subscription_id
FROM (SELECT count(*) AS n FROM public.customer_subscriptions
      WHERE stripe_subscription_id IS NOT NULL AND btrim(stripe_subscription_id)<>''
      GROUP BY stripe_subscription_id HAVING count(*)>1) d;
-- SEND BACK: counts only; no IDs. `stripe_customer_id` renomeada->legacy;
-- nada `DROP COLUMN`; verificar índices/FKs/policies no nome antigo; duplicados.


-- ============================================================================
-- BLOCK D0 — PRECONDIÇÃO assinaturas/períodos/consumo; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.customer_subscriptions') IS NOT NULL AS customer_subscriptions_existe,
       to_regclass('public.subscription_periods') IS NOT NULL AS subscription_periods_existe,
       to_regclass('public.subscription_usage') IS NOT NULL AS subscription_usage_existe,
       to_regclass('public.clientes') IS NOT NULL AS clientes_existe,
       to_regclass('public.profissionais') IS NOT NULL AS profissionais_existe,
       to_regclass('public.planos') IS NOT NULL AS planos_existe,
       to_regclass('public.servicos') IS NOT NULL AS servicos_existe,
       to_regclass('public.agendamentos') IS NOT NULL AS agendamentos_existe;
SELECT table_name,column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('customer_subscriptions','subscription_periods','subscription_usage')
ORDER BY table_name,column_name;


-- ============================================================================
-- BLOCK D1 — CONDICIONAL em D0 todos `true` + colunas necessárias
-- ============================================================================
SELECT count(*) AS duplicados_tuple, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT professional_id,client_id,plan_id,count(*) n FROM public.customer_subscriptions GROUP BY 1,2,3 HAVING count(*)>1) d;
SELECT count(*) AS orfas_cliente FROM public.customer_subscriptions cs LEFT JOIN public.clientes c ON c.id=cs.client_id WHERE c.id IS NULL;
SELECT count(*) AS orfas_profissional FROM public.customer_subscriptions cs LEFT JOIN public.profissionais p ON p.id=cs.professional_id WHERE p.id IS NULL;
SELECT count(*) AS orfas_plano FROM public.customer_subscriptions cs LEFT JOIN public.planos pl ON pl.id=cs.plan_id WHERE pl.id IS NULL;
SELECT count(*) AS subscriptions_cross_tenant FROM public.customer_subscriptions cs JOIN public.clientes c ON c.id=cs.client_id WHERE c.professional_id<>cs.professional_id;
SELECT count(*) AS subscriptions_plano_cross_tenant FROM public.customer_subscriptions cs JOIN public.planos pl ON pl.id=cs.plan_id WHERE pl.professional_id<>cs.professional_id;
SELECT count(*) FILTER (WHERE status IS NULL) AS status_null,
       count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('incomplete','trialing','active','past_due','canceled','unpaid','incomplete_expired')) AS invalid_customer_subscription_status
FROM public.customer_subscriptions;

SELECT count(*) AS duplicados_subscription_period, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT subscription_id,period_start,count(*) n FROM public.subscription_periods GROUP BY 1,2 HAVING count(*)>1) d;
SELECT count(*) AS periodo_invalido FROM public.subscription_periods WHERE NOT (period_end>period_start);
SELECT count(*) AS allowances_null FROM public.subscription_periods WHERE allowances IS NULL;
SELECT count(*) AS allowances_nao_objeto FROM public.subscription_periods WHERE allowances IS NOT NULL AND jsonb_typeof(allowances)<>'object';
SELECT count(*) FILTER (WHERE status IS NULL) AS period_status_null,
       count(*) FILTER (WHERE status IS NOT NULL AND status NOT IN ('open','closed')) AS invalid_period_status
FROM public.subscription_periods;
SELECT count(*) AS orfas_periodo FROM public.subscription_periods sp LEFT JOIN public.customer_subscriptions cs ON cs.id=sp.subscription_id WHERE cs.id IS NULL;

SELECT count(*) AS orfas_usage_period FROM public.subscription_usage su LEFT JOIN public.subscription_periods sp ON sp.id=su.period_id WHERE sp.id IS NULL;
SELECT count(*) AS orfas_usage_servico FROM public.subscription_usage su LEFT JOIN public.servicos s ON s.id=su.servico_id WHERE s.id IS NULL;
SELECT count(*) AS orfas_usage_appointment FROM public.subscription_usage su LEFT JOIN public.agendamentos a ON a.id=su.appointment_id WHERE a.id IS NULL;
SELECT count(*) AS invalid_usage_quantity_null FROM public.subscription_usage WHERE quantity IS NULL;
SELECT count(*) AS invalid_usage_quantity FROM public.subscription_usage WHERE quantity IS NOT NULL AND quantity<=0;
-- SEND BACK: counts. `contracted_allowances`, `allowances` JSON object snapshot.


-- ============================================================================
-- BLOCK E0 — PRECONDIÇÃO `plano_servicos`; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.plano_servicos') IS NOT NULL AS plano_servicos_existe,
       to_regclass('public.planos') IS NOT NULL AS planos_existe,
       to_regclass('public.servicos') IS NOT NULL AS servicos_existe;
SELECT column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='plano_servicos'
  AND column_name IN ('plan_id','servico_id','quantidade')
ORDER BY column_name;


-- ============================================================================
-- BLOCK E1 — CONDICIONAL em E0 todos `true`
-- ============================================================================
SELECT count(*) AS invalid_quantidade_null FROM public.plano_servicos WHERE quantidade IS NULL;
SELECT count(*) AS invalid_quantidade FROM public.plano_servicos WHERE quantidade IS NOT NULL AND quantidade<=0;
SELECT count(*) AS orfas_plano_servicos_plano FROM public.plano_servicos ps LEFT JOIN public.planos pl ON pl.id=ps.plan_id WHERE pl.id IS NULL;
SELECT count(*) AS orfas_plano_servicos_servico FROM public.plano_servicos ps LEFT JOIN public.servicos s ON s.id=ps.servico_id WHERE s.id IS NULL;
SELECT count(*) AS plano_servicos_cross_tenant FROM public.plano_servicos ps
JOIN public.planos pl ON pl.id=ps.plan_id JOIN public.servicos s ON s.id=ps.servico_id WHERE s.professional_id<>pl.professional_id;
-- SEND BACK: counts.


-- ============================================================================
-- BLOCK F0 — PRECONDIÇÃO `clientes` + cols; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.clientes') IS NOT NULL AS clientes_existe;
SELECT column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='clientes'
  AND column_name IN ('id','professional_id','access_code','phone','email','name')
ORDER BY column_name;


-- ============================================================================
-- BLOCK F1 — CONDICIONAL em F0 `clientes` + `professional_id`,`access_code`
-- `access_code` colisões + código+contato; não expor PII.
-- ============================================================================
SELECT count(*) AS codigos_presentes_em_multiplos_profissionais, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT count(DISTINCT professional_id) AS n_pros,count(*) n FROM public.clientes
      WHERE access_code IS NOT NULL AND btrim(access_code)<>'' GROUP BY access_code HAVING count(DISTINCT professional_id)>1) d;
SELECT count(*) AS grupos_duplicados_mesmo_tenant, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT professional_id,access_code,count(*) n FROM public.clientes
      WHERE access_code IS NOT NULL AND btrim(access_code)<>'' GROUP BY professional_id,access_code HAVING count(*)>1) d;
SELECT count(*) AS access_code_null FROM public.clientes WHERE access_code IS NULL;
SELECT count(*) AS access_code_vazio FROM public.clientes WHERE access_code IS NOT NULL AND btrim(access_code)='';
SELECT count(*) AS access_code_invalido FROM public.clientes
WHERE access_code IS NOT NULL AND btrim(access_code)<>'' AND access_code!~'^[0-9]{6}$';
SELECT count(*) AS clientes_sem_access_code FROM public.clientes WHERE access_code IS NULL OR btrim(access_code)='';


-- ============================================================================
-- BLOCK F1-combo — CONDICIONAL F0 + `phone`,`email`; combinação código+contato
-- ============================================================================
SELECT count(*) AS grupos_codigo_contato_colidindo, coalesce(sum(n),0) AS linhas_em_grupos
FROM (SELECT access_code, lower(nullif(btrim(email),'')) email_norm,
             regexp_replace(coalesce(phone,''),'\D','','g') phone_digits, count(*) n
      FROM public.clientes
      WHERE access_code~'^[0-9]{6}$'
        AND (nullif(btrim(email),'') IS NOT NULL OR regexp_replace(coalesce(phone,''),'\D','','g')<>'')
      GROUP BY access_code,email_norm,phone_digits HAVING count(*)>1) d;
SELECT count(*) AS clientes_sem_telefone_e_sem_email FROM public.clientes
WHERE (phone IS NULL OR regexp_replace(phone,'\D','','g')='') AND (email IS NULL OR btrim(email)='');
-- SEND BACK: counts only; no contact/PII. `_professional_id` NULL risk + tenant join.


-- ============================================================================
-- BLOCK F2a — CONDICIONAL `to_regprocedure lookup_client_subscriptions`=true
-- ============================================================================
SELECT pg_get_functiondef(p.oid) AS definicao
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname='lookup_client_subscriptions' ORDER BY 1;
-- SEND BACK: definition. Not executed. `_professional_id` NULL + access_code collision.


-- ============================================================================
-- BLOCK G0 — PRECONDIÇÃO `public_contact_attempts`; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.public_contact_attempts') IS NOT NULL AS public_contact_attempts_existe;
SELECT column_name,data_type,is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='public_contact_attempts'
ORDER BY column_name;


-- ============================================================================
-- BLOCK G1 — CONDICIONAL em G0 `public_contact_attempts` exists; no `contact` PII
-- ============================================================================
SELECT conname, pg_get_constraintdef(oid) AS def
FROM pg_constraint WHERE conrelid=to_regclass('public.public_contact_attempts') ORDER BY conname;
SELECT count(*) AS public_contact_attempts_rows FROM public.public_contact_attempts;
-- `contact` NOT selected. `check_contact_rate_limit` NOT called.
-- SEND BACK: output.


-- ============================================================================
-- BLOCK H0 — PRECONDIÇÃO `agendamentos` + `customer_subscriptions`; catalogo
-- ============================================================================
SELECT to_regclass('public.agendamentos') IS NOT NULL AS agendamentos_existe,
       to_regclass('public.customer_subscriptions') IS NOT NULL AS customer_subscriptions_existe;
SELECT table_name,column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name='agendamentos'
ORDER BY ordinal_position;


-- ============================================================================
-- BLOCK H1 — CONDICIONAL em H0 `agendamentos`; constraints/triggers/policies
-- preservação avulso + `no_conflito`. NOT NULL handled by catalog.
-- ============================================================================
SELECT conname,contype,pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid=to_regclass('public.agendamentos') ORDER BY conname;
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='agendamentos' ORDER BY indexname;
SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.agendamentos') AND conname='no_conflito_agendamentos') AS no_conflito_agendamentos_existe;
SELECT t.tgname,t.tgenabled,p.proname,p.prosecdef,pg_get_triggerdef(t.oid) AS definicao
FROM pg_trigger t
JOIN pg_proc p ON p.oid=t.tgfoid
JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace ns ON ns.oid=c.relnamespace
WHERE NOT t.tgisinternal AND ns.nspname='public'
  AND t.tgname IN
 ('trg_agendamentos_atualizado','trg_appointment_access_code','trg_auto_link_client',
  'trg_prevent_booking_abuse','trg_rate_limit_public_booking','trg_client_access_code',
  'trg_rbac_write_planos','trg_rbac_delete_planos','trg_rbac_write_plano_servicos','trg_rbac_delete_plano_servicos')
ORDER BY t.tgname;
SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname='public' AND tablename='agendamentos' ORDER BY policyname;
-- SEND BACK: output. Avulso `public create agendamentos`, `owner`, `service_role`.


-- ============================================================================
-- BLOCK H2 — CONDICIONAL `agendamentos.customer_subscription_id` existe
-- ============================================================================
SELECT count(*) AS agendamentos_subscription_orfas
FROM public.agendamentos a
LEFT JOIN public.customer_subscriptions cs ON cs.id=a.customer_subscription_id
WHERE a.customer_subscription_id IS NOT NULL AND cs.id IS NULL;
-- SEND BACK: count. Only run if customer_subscription_id exists (H0 + A2).


-- ============================================================================
-- BLOCK I0 — PRECONDIÇÃO; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.agendamentos') IS NOT NULL AS agendamentos_existe,
       to_regclass('public.subscription_periods') IS NOT NULL AS subscription_periods_existe;
SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='agendamentos' AND column_name='status';
SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='subscription_periods' AND column_name='period_end';
SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='subscription_periods' AND column_name='period_start';


-- ============================================================================
-- BLOCK I1a — CONDICIONAL `agendamentos.status`; NULL separato; NOT IN safe
-- ============================================================================
SELECT count(*) FILTER (WHERE status IS NULL) AS status_null,
       count(*) FILTER (WHERE status IS NOT NULL AND status::text NOT IN ('confirmed','cancelled','completed')) AS agendamentos_status_invalidos
FROM public.agendamentos;


-- ============================================================================
-- BLOCK I1b — CONDICIONAL `subscription_periods.period_start/end`; NOT IN safe
-- ============================================================================
SELECT count(*) FILTER (WHERE period_start IS NULL OR period_end IS NULL) AS periodo_datas_null,
       count(*) FILTER (WHERE period_start IS NOT NULL AND period_end IS NOT NULL AND NOT (period_end>period_start)) AS periodo_invalido
FROM public.subscription_periods;


-- ============================================================================
-- BLOCK J0 — PRECONDIÇÃO novas cols `agendamentos`; INCONDICIONAL catalogo
-- ============================================================================
SELECT to_regclass('public.agendamentos') IS NOT NULL AS agendamentos_existe;
SELECT column_name FROM information_schema.columns
WHERE table_schema='public' AND table_name='agendamentos'
  AND column_name IN ('billing_source','covered_amount_cents','service_list_price_cents','customer_subscription_id')
ORDER BY column_name;


-- ============================================================================
-- BLOCK J1 — CONDICIONAL J0 `billing_source`,`covered_amount_cents`,
--            `service_list_price_cents` existem; NULL separato; NOT IN safe
-- ============================================================================
SELECT count(*) FILTER (WHERE billing_source IS NULL) AS billing_source_null,
       count(*) FILTER (WHERE billing_source IS NOT NULL AND billing_source NOT IN ('single','subscription')) AS invalid_billing_source,
       count(*) FILTER (WHERE covered_amount_cents IS NULL) AS covered_null,
       count(*) FILTER (WHERE covered_amount_cents IS NOT NULL AND covered_amount_cents<0) AS covered_negativo,
       count(*) FILTER (WHERE service_list_price_cents IS NOT NULL AND service_list_price_cents<0) AS list_price_negativo
FROM public.agendamentos;
-- SEND BACK: counts. Only run if the required columns exist.


-- ============================================================================
-- FIM — nada escrito. Resultados reais ainda necessários antes da migration.
-- ============================================================================

-- ============================================================================
-- BLOCKS N (SEGUNDA REVISÃO) — INCONDICIONAL catálogo; nada executado
-- ============================================================================
SELECT n.sig, (to_regprocedure(n.sig) IS NOT NULL) AS existe
FROM (VALUES
  ('public.lookup_client_appointments(text,text,uuid)'),
  ('public.client_cancel_appointment(uuid,text,text,uuid)'),
  ('public.client_reschedule_appointment(uuid,text,timestamp with time zone,text,uuid)'),
  ('public.fill_period_grace_snapshot()'),
  ('public.enforce_usage_period_validity()'),
  ('public.classify_appointment_actor()'),
  ('public.settle_subscription_usage()'),
  ('public.enforce_reschedule_period_validity()')
) n(sig) ORDER BY n.sig;

SELECT n.tbl, n.col, EXISTS (
  SELECT 1 FROM information_schema.columns c
  WHERE c.table_schema='public' AND c.table_name=n.tbl AND c.column_name=n.col
) AS existe
FROM (VALUES
  ('profissionais','cancellation_window_hours'),
  ('profissionais','late_cancel_policy'),
  ('profissionais','no_show_policy'),
  ('profissionais','payment_grace_days'),
  ('customer_subscriptions','contracted_grace_usage_days'),
  ('subscription_periods','grace_usage_days'),
  ('subscription_usage','status'),
  ('subscription_usage','consumed_at'),
  ('subscription_usage','released_at'),
  ('subscription_usage','release_reason')
) n(tbl, col) ORDER BY n.tbl, n.col;

SELECT 'appointment_status no_show' AS obj, EXISTS (
  SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
  WHERE t.typname='appointment_status' AND e.enumlabel='no_show'
) AS existe;
