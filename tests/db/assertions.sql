-- Testes comportamentais REAIS sobre PostgreSQL descartável (nunca remoto).
-- Cada bloco falha com exceção explícita; o runner para no primeiro erro.
--
-- Adaptado ao schema/comportamento da main (18/12/2026). A versão anterior
-- veio dos PRs #1/#2 não mergeados e testava objetos que não existem na
-- main. Removido/ajustado, para voltar quando os PRs forem recuperados:
--   * lookup_client_appointments(contact, code, professional_id) ->
--     na main é (contact, code) e o tenant é descoberto pelo código.
--   * client_cancel_appointment(..., professional_id) e o ledger
--     reserved/consumed/released (subscription_usage.status/release_reason/
--     released_at): na main o cancelamento do cliente só é aceito com mais
--     de 24h de antecedência e subscription_usage não tem status.
--   * §5.3 reagendamento bloqueado fora do período, §10 troca de plano
--     (subscription_plan_changes, pending_plan_*), §11 estornos/disputas
--     (subscription_refunds, billing_disputes), §13 lookup_client_benefits
--     e aceite de política (agendamentos.policy_version/policy_accepted_at):
--     tabelas/funções/colunas inexistentes na main.
--   * §2.3 UPDATE financeiro bloqueado: na main a proteção é no INSERT
--     (trigger + policy pública); o dono autenticado ainda consegue UPDATE
--     dos campos financeiros. O teste cobre o INSERT, que é a garantia real.

\echo '--- §3: lookup_client_appointments isolado por estabelecimento ---'
SET ROLE anon;
DO $$
DECLARE
  n INT;
  so_um BOOLEAN;
BEGIN
  SELECT count(*), bool_and(professional_id = '10000000-0000-0000-0000-000000000001')
    INTO n, so_um
  FROM public.lookup_client_appointments('11999990000', '123456');
  IF n <> 1 OR NOT coalesce(so_um, false) THEN
    RAISE EXCEPTION '§3: código de A retornou % linhas (esperado 1, só de A)', n;
  END IF;

  SELECT count(*), bool_and(professional_id = '10000000-0000-0000-0000-000000000002')
    INTO n, so_um
  FROM public.lookup_client_appointments('11999990000', '222222');
  IF n <> 1 OR NOT coalesce(so_um, false) THEN
    RAISE EXCEPTION '§3: código de B retornou % linhas (esperado 1, só de B)', n;
  END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11999990000', '000000');
  IF n <> 0 THEN RAISE EXCEPTION '§3: código errado retornou %', n; END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11000000000', '123456');
  IF n <> 0 THEN RAISE EXCEPTION '§3: contato de outro cliente retornou %', n; END IF;
END $$;
RESET ROLE;

\echo '--- §2.3: insert financeiro é bloqueado mesmo com GUC falsificado ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) AS jwt_owner;
SELECT set_config('agendai.subscription_booking', 'on', false) AS guc_falsificado;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.agendamentos
      (professional_id, service_id, client_name, client_phone, starts_at, ends_at,
       status, service_snapshot_name, service_snapshot_price_cents, access_code,
       customer_subscription_id, billing_source, service_list_price_cents, covered_amount_cents)
    VALUES
      ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
       'Cliente A', '(11) 99999-0000', now() + interval '10 days', now() + interval '10 days 30 minutes',
       'confirmed', 'Corte A', 0, '123456',
       '60000000-0000-0000-0000-000000000001', 'subscription', 5000, 5000);
    RAISE EXCEPTION '§2.3: insert financeiro foi aceito com GUC falsificado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT set_config('agendai.subscription_booking', '', false);
SELECT set_config('request.jwt.claim.sub', '', false);
-- Update não financeiro continua permitido (dono do estabelecimento).
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET notes = 'ok nao financeiro'
   WHERE id = '50000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§2.3: update não financeiro não passou (linhas=%)', n; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

\echo '--- prepara agendamentos de teste (tardio, estabelecimento, conclusão) ---'
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('50000000-0000-0000-0000-000000000003'::uuid, now() + interval '2 hours'),
      ('50000000-0000-0000-0000-000000000004'::uuid, now() + interval '3 days'),
      ('50000000-0000-0000-0000-000000000006'::uuid, now() + interval '5 days')
    ) v(id, starts_at)
  LOOP
    PERFORM set_config('session_replication_role', 'replica', true);
    INSERT INTO public.agendamentos
      (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents, access_code)
    VALUES
      (r.id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', r.starts_at, r.starts_at + interval '30 minutes', 'confirmed', 'Corte A', 5000, '123456')
    ON CONFLICT (id) DO NOTHING;
    PERFORM set_config('session_replication_role', 'origin', true);
  END LOOP;
END $$;

\echo '--- §5.1: cancelamento pelo cliente com antecedência (>24h) ---'
SET ROLE anon;
DO $$
DECLARE ok BOOLEAN;
BEGIN
  SELECT public.client_cancel_appointment('50000000-0000-0000-0000-000000000001', '11999990000', '123456') INTO ok;
  IF ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION '§5.1: cancelamento cedo deveria retornar true (obteve %)', ok;
  END IF;
END $$;
RESET ROLE;
DO $$
DECLARE st TEXT;
BEGIN
  SELECT status::text INTO st FROM public.agendamentos
   WHERE id = '50000000-0000-0000-0000-000000000001';
  IF st <> 'cancelled' THEN
    RAISE EXCEPTION '§5.1: esperado cancelled, obtido %', st;
  END IF;
END $$;

\echo '--- §4: reexecução do cancelamento é idempotente (retorna false) ---'
SET ROLE anon;
DO $$
DECLARE ok BOOLEAN;
BEGIN
  SELECT public.client_cancel_appointment('50000000-0000-0000-0000-000000000001', '11999990000', '123456') INTO ok;
  IF ok IS DISTINCT FROM false THEN
    RAISE EXCEPTION '§4: reexecução deveria retornar false (obteve %)', ok;
  END IF;
END $$;
RESET ROLE;

\echo '--- §5.1: cancelamento tardio (<24h) é recusado na main ---'
SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.client_cancel_appointment('50000000-0000-0000-0000-000000000003', '11999990000', '123456');
    RAISE EXCEPTION '§5.1: cancelamento tardio foi aceito';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE '§5.1:%' THEN RAISE; END IF;
    NULL; -- recusa esperada da regra de 24h
  END;
END $$;
RESET ROLE;
DO $$
DECLARE st TEXT;
BEGIN
  SELECT status::text INTO st FROM public.agendamentos
   WHERE id = '50000000-0000-0000-0000-000000000003';
  IF st <> 'confirmed' THEN
    RAISE EXCEPTION '§5.1: tardio deveria seguir confirmed, obtido %', st;
  END IF;
END $$;

\echo '--- §5.2: cancelamento pelo estabelecimento; outro dono não alcança ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET status = 'cancelled'
   WHERE id = '50000000-0000-0000-0000-000000000004';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION '§5.2: outro estabelecimento alterou % linhas', n; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET status = 'cancelled'
   WHERE id = '50000000-0000-0000-0000-000000000004';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§5.2: dono não cancelou (linhas=%)', n; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

\echo '--- §4: conclusão pelo estabelecimento ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET status = 'completed'
   WHERE id = '50000000-0000-0000-0000-000000000006';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§4: dono não concluiu (linhas=%)', n; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

\echo '--- §7/§9: benefícios dentro da tolerância do plano; fora, nenhum ---'
DO $$
DECLARE g INT;
BEGIN
  SELECT grace_usage_days INTO g FROM public.planos
   WHERE id = '30000000-0000-0000-0000-000000000001';
  IF g <> 3 THEN RAISE EXCEPTION '§9: plano A deveria ter grace=3 (obtido %)', g; END IF;
END $$;
-- Período vigente: benefício disponível.
SET ROLE service_role;
DO $$
DECLARE q INT; rem INT;
BEGIN
  SELECT quantity, remaining INTO q, rem
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11999990000', '123456');
  IF q IS DISTINCT FROM 2 OR rem IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '§7: período vigente deveria dar q=2 rem=2, obtido q=% rem=%', q, rem;
  END IF;
END $$;
RESET ROLE;
-- Período terminou há 1h, tolerância de 3 dias: ainda concede.
UPDATE public.subscription_periods
   SET period_end = now() - interval '1 hour'
 WHERE id = '70000000-0000-0000-0000-000000000001';
UPDATE public.customer_subscriptions
   SET current_period_end = now() - interval '1 hour'
 WHERE id = '60000000-0000-0000-0000-000000000001';
SET ROLE service_role;
DO $$
DECLARE q INT;
BEGIN
  SELECT max(quantity) INTO q
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11999990000', '123456');
  IF q IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '§7: dentro da tolerância deveria conceder 2, obtido %', q;
  END IF;
END $$;
RESET ROLE;
-- Tolerância vencida: nenhum benefício.
UPDATE public.subscription_periods
   SET period_start = now() - interval '40 days', period_end = now() - interval '10 days'
 WHERE id = '70000000-0000-0000-0000-000000000001';
UPDATE public.customer_subscriptions
   SET current_period_start = now() - interval '40 days', current_period_end = now() - interval '10 days'
 WHERE id = '60000000-0000-0000-0000-000000000001';
SET ROLE service_role;
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11999990000', '123456');
  IF n <> 0 THEN
    RAISE EXCEPTION '§7: tolerância vencida ainda concedeu % benefícios', n;
  END IF;
END $$;
RESET ROLE;

\echo '--- §13: benefícios do cliente (contratado/usado/disponível) ---'
-- Novo cliente/assinatura limpos para provar a contagem de uso.
INSERT INTO public.clientes (id, professional_id, name, phone, access_code)
VALUES ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Cliente C', '(11) 98888-7777', '654321');
INSERT INTO public.customer_subscriptions (id, professional_id, client_id, plan_id, status, contracted_allowances, usage_allowed, current_period_start, current_period_end)
VALUES ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', 'active', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, true, now() - interval '1 day', now() + interval '29 days');
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, status)
VALUES ('70000000-0000-0000-0000-000000000006', '60000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '29 days', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 'open');
INSERT INTO public.subscription_usage (subscription_id, period_id, servico_id, appointment_id, quantity)
VALUES ('60000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 1);
SET ROLE service_role;
DO $$
DECLARE q INT; u INT; rem INT; n INT;
BEGIN
  SELECT quantity, used, remaining INTO q, u, rem
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11988887777', '654321');
  IF q IS NULL THEN RAISE EXCEPTION '§13: nenhum benefício retornado'; END IF;
  IF q <> 2 OR u <> 1 OR rem <> 1 THEN
    RAISE EXCEPTION '§13: esperado q=2 u=1 rem=1, obtido q=% u=% rem=%', q, u, rem;
  END IF;
  SELECT count(*) INTO n
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000002', '11988887777', '654321');
  IF n <> 0 THEN RAISE EXCEPTION '§13: outro estabelecimento retornou % linhas', n; END IF;
END $$;
RESET ROLE;
-- anon não executa a RPC de benefícios (só service_role).
SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11988887777', '654321');
    RAISE EXCEPTION '§13: anon executou get_subscription_benefits';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- =====================================================================
-- §14 — Correções de segurança SQL/RLS (migração 20261222010000)
-- Inserir em tests/db/assertions.sql ANTES do echo final
-- ('TODOS OS TESTES DE BANCO PASSARAM').
--
-- Pré-requisito no fixture (tests/db/fixture.sql), depois de inserir os
-- profissionais A/B — sem assinatura SaaS os triggers de pausa já
-- bloqueiam as escritas do dono das seções anteriores (§2.3, §5.x),
-- ou seja, os testes de banco quebraram com a migração
-- 20261221235900 se o fixture não ganhar isto:
--
--   INSERT INTO public.saas_subscriptions
--     (professional_id, saas_plan_id, status, trial_ends_at,
--      current_period_start, current_period_end)
--   SELECT p.id, sp.id, 'trialing', now() + interval '14 days',
--          now(), now() + interval '14 days'
--   FROM public.profissionais p
--   CROSS JOIN public.saas_plans sp
--   WHERE sp.slug = 'essencial'
--     AND p.id IN ('10000000-0000-0000-0000-000000000001',
--                  '10000000-0000-0000-0000-000000000002')
--   ON CONFLICT (professional_id) DO NOTHING;
--
-- (O fixture roda com session_replication_role=replica, então o trigger
-- de trial ao criar profissional não dispara lá; em produção dispara.)
-- =====================================================================

\echo '--- §14: setup (A ativo, B pausado, funcionário/bloqueios com segredo) ---'
SET session_replication_role = replica;
INSERT INTO public.saas_subscriptions
  (professional_id, saas_plan_id, status, current_period_start, current_period_end)
SELECT p.id, sp.id, 'active', now() - interval '1 day', now() + interval '29 days'
FROM public.profissionais p CROSS JOIN public.saas_plans sp
WHERE sp.slug = 'essencial' AND p.id = '10000000-0000-0000-0000-000000000001'
ON CONFLICT (professional_id) DO UPDATE
  SET status = 'active', current_period_end = now() + interval '29 days',
      trial_ends_at = NULL, past_due_since = NULL;
INSERT INTO public.saas_subscriptions
  (professional_id, saas_plan_id, status, current_period_start, current_period_end)
SELECT p.id, sp.id, 'canceled', now() - interval '30 days', now() - interval '1 day'
FROM public.profissionais p CROSS JOIN public.saas_plans sp
WHERE sp.slug = 'essencial' AND p.id = '10000000-0000-0000-0000-000000000002'
ON CONFLICT (professional_id) DO UPDATE
  SET status = 'canceled', current_period_end = now() - interval '1 day',
      trial_ends_at = NULL, past_due_since = NULL;
INSERT INTO public.funcionarios (id, professional_id, name, is_active, commission_percent)
VALUES
  ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Func A', true, 25),
  ('80000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Func B', true, 10)
ON CONFLICT (id) DO UPDATE SET commission_percent = EXCLUDED.commission_percent;
INSERT INTO public.bloqueios (id, professional_id, starts_at, ends_at, reason)
VALUES ('81000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
        now() + interval '5 days', now() + interval '6 days', 'Motivo secreto A')
ON CONFLICT (id) DO UPDATE SET reason = EXCLUDED.reason;
INSERT INTO public.bloqueios_funcionario (id, employee_id, starts_at, ends_at, reason)
VALUES ('82000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001',
        now() + interval '5 days', now() + interval '6 days', 'Motivo secreto func A')
ON CONFLICT (id) DO UPDATE SET reason = EXCLUDED.reason;
SET session_replication_role = origin;

\echo '--- §14.1: entitlement fail-closed ---'
-- trial sem data = sem acesso; active vencido há 2d = margem, há 4d = fora;
-- past_due futuro clampado = dentro da carência; past_due há 8d = fora.
UPDATE public.saas_subscriptions
   SET status = 'trialing', trial_ends_at = NULL
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SET ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', false);
DO $$
BEGIN
  IF public.saas_access_allowed('10000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION '§14.1: trial sem data concedeu acesso';
  END IF;
END $$;
RESET ROLE;
UPDATE public.saas_subscriptions
   SET status = 'active', current_period_end = now() - interval '2 days'
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SET ROLE service_role;
DO $$
BEGIN
  IF NOT public.saas_access_allowed('10000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION '§14.1: active vencido há 2 dias deveria estar na margem de 3';
  END IF;
END $$;
RESET ROLE;
UPDATE public.saas_subscriptions
   SET current_period_end = now() - interval '4 days'
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SET ROLE service_role;
DO $$
BEGIN
  IF public.saas_access_allowed('10000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION '§14.1: active vencido há 4 dias concedeu acesso';
  END IF;
END $$;
RESET ROLE;
UPDATE public.saas_subscriptions
   SET status = 'past_due', past_due_since = now() + interval '10 days'
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SET ROLE service_role;
DO $$
BEGIN
  IF NOT public.saas_access_allowed('10000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION '§14.1: past_due futuro (clampado) deveria estar na carência';
  END IF;
END $$;
RESET ROLE;
UPDATE public.saas_subscriptions
   SET past_due_since = now() - interval '8 days'
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SET ROLE service_role;
DO $$
BEGIN
  IF public.saas_access_allowed('10000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION '§14.1: past_due há 8 dias concedeu acesso';
  END IF;
END $$;
RESET ROLE;
-- B volta a pausado para o restante da seção.
UPDATE public.saas_subscriptions
   SET status = 'canceled', current_period_end = now() - interval '1 day',
       past_due_since = NULL
 WHERE professional_id = '10000000-0000-0000-0000-000000000002';
SELECT set_config('request.jwt.claim.role', '', false);

\echo '--- §14.2: booking público respeita a pausa; service_role não é bloqueado ---'
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', 'anon', false);
SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.agendamentos
      (professional_id, service_id, client_name, client_phone, starts_at, ends_at,
       status, service_snapshot_name, service_snapshot_price_cents,
       billing_source, covered_amount_cents)
    VALUES
      ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002',
       'Cliente Sec', '11977770000', now() + interval '20 days',
       now() + interval '20 days 30 minutes', 'confirmed', 'Corte B', 7000, 'single', 0);
    RAISE EXCEPTION '§14.2: booking anon entrou em estabelecimento pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  -- Desde 20261222010000 não há mais policy pública de insert: anon não
  -- insere direto nem no estabelecimento ativo (RLS). O booking público
  -- legítimo entra via POST /api/booking/create (service_role, abaixo),
  -- que confere Turnstile + pausa no servidor.
  BEGIN
    INSERT INTO public.agendamentos
      (professional_id, service_id, client_name, client_phone, starts_at, ends_at,
       status, service_snapshot_name, service_snapshot_price_cents,
       billing_source, covered_amount_cents)
    VALUES
      ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
       'Cliente Sec', '11977770000', now() + interval '20 days',
       now() + interval '20 days 30 minutes', 'confirmed', 'Corte A', 5000, 'single', 0);
    RAISE EXCEPTION '§14.2: insert anon direto entrou no estabelecimento ativo';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- anon não consulta o boolean de assinatura de ninguém.
  BEGIN
    PERFORM public.saas_access_allowed('10000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION '§14.2: anon executou saas_access_allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', false);
-- Caminho legítimo do booking público (POST /api/booking/create): insert
-- service_role no estabelecimento ativo entra. (+19d: +20d é do §15.)
INSERT INTO public.agendamentos
  (professional_id, service_id, client_name, client_phone, starts_at, ends_at,
   status, service_snapshot_name, service_snapshot_price_cents,
   billing_source, covered_amount_cents)
VALUES
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   'Cliente Sec', '11977770000', now() + interval '19 days',
   now() + interval '19 days 30 minutes', 'confirmed', 'Corte A', 5000, 'single', 0);
INSERT INTO public.agendamentos
  (professional_id, service_id, client_name, client_phone, starts_at, ends_at,
   status, service_snapshot_name, service_snapshot_price_cents,
   billing_source, covered_amount_cents)
VALUES
  ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002',
   'Cliente Sec SR', '11977770001', now() + interval '21 days',
   now() + interval '21 days 30 minutes', 'confirmed', 'Corte B', 7000, 'single', 0);
RESET ROLE;
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §14.3: tabelas estendidas + UPDATE de profissionais bloqueados na pausa ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.plano_servicos (plan_id, servico_id, quantidade)
    VALUES ('30000000-0000-0000-0000-000000000002',
            '20000000-0000-0000-0000-000000000002', 1);
    RAISE EXCEPTION '§14.3: plano_servicos escreveu pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  BEGIN
    INSERT INTO public.servicos_funcionario (employee_id, service_id)
    VALUES ('80000000-0000-0000-0000-000000000002',
            '20000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION '§14.3: servicos_funcionario escreveu pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  BEGIN
    INSERT INTO public.disponibilidade_funcionario
      (employee_id, weekday, start_time, end_time)
    VALUES ('80000000-0000-0000-0000-000000000002', 1, '09:00', '18:00');
    RAISE EXCEPTION '§14.3: disponibilidade_funcionario escreveu pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  BEGIN
    INSERT INTO public.bloqueios_funcionario (employee_id, starts_at, ends_at, reason)
    VALUES ('80000000-0000-0000-0000-000000000002',
            now() + interval '3 days', now() + interval '4 days', 'x');
    RAISE EXCEPTION '§14.3: bloqueios_funcionario escreveu pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  BEGIN
    UPDATE public.profissionais SET business_name = 'Est B pausado'
     WHERE id = '10000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION '§14.3: UPDATE de profissionais escreveu pausado';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §14.4: commission_percent/reason fora da leitura pública ---'
SET ROLE anon;
SELECT set_config('request.jwt.claim.role', 'anon', false);
SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.funcionarios
   WHERE professional_id = '10000000-0000-0000-0000-000000000001';
  IF n < 1 THEN RAISE EXCEPTION '§14.4: leitura pública de funcionarios quebrou'; END IF;
  SELECT count(*) INTO n FROM public.bloqueios
   WHERE professional_id = '10000000-0000-0000-0000-000000000001';
  IF n < 1 THEN RAISE EXCEPTION '§14.4: leitura pública de bloqueios quebrou'; END IF;
  BEGIN
    PERFORM commission_percent FROM public.funcionarios LIMIT 1;
    RAISE EXCEPTION '§14.4: anon leu commission_percent';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM reason FROM public.bloqueios LIMIT 1;
    RAISE EXCEPTION '§14.4: anon leu bloqueios.reason';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM reason FROM public.bloqueios_funcionario LIMIT 1;
    RAISE EXCEPTION '§14.4: anon leu bloqueios_funcionario.reason';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
-- authenticated não-dono também não lê direto; dono lê via RPC; outro dono, nada.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE n INT;
BEGIN
  BEGIN
    PERFORM commission_percent FROM public.funcionarios
     WHERE professional_id = '10000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION '§14.4: authenticated não-dono leu commission_percent';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT count(*) INTO n
  FROM public.get_my_employees('10000000-0000-0000-0000-000000000001');
  IF n <> 0 THEN RAISE EXCEPTION '§14.4: get_my_employees vazou para outro dono (%)', n; END IF;
  SELECT count(*) INTO n
  FROM public.get_my_bloqueios('10000000-0000-0000-0000-000000000001');
  IF n <> 0 THEN RAISE EXCEPTION '§14.4: get_my_bloqueios vazou para outro dono (%)', n; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE v NUMERIC; r TEXT;
BEGIN
  SELECT commission_percent INTO v
  FROM public.get_my_employees('10000000-0000-0000-0000-000000000001')
  WHERE id = '80000000-0000-0000-0000-000000000001';
  IF v IS DISTINCT FROM 25 THEN
    RAISE EXCEPTION '§14.4: dono não leu a comissão via RPC (obteve %)', v;
  END IF;
  SELECT reason INTO r
  FROM public.get_my_bloqueios('10000000-0000-0000-0000-000000000001')
  WHERE id = '81000000-0000-0000-0000-000000000001';
  IF r IS DISTINCT FROM 'Motivo secreto A' THEN
    RAISE EXCEPTION '§14.4: dono não leu bloqueios.reason via RPC (obteve %)', r;
  END IF;
  SELECT reason INTO r
  FROM public.get_my_employee_bloqueios('80000000-0000-0000-0000-000000000001')
  WHERE id = '82000000-0000-0000-0000-000000000001';
  IF r IS DISTINCT FROM 'Motivo secreto func A' THEN
    RAISE EXCEPTION '§14.4: dono não leu bloqueios_funcionario.reason via RPC (obteve %)', r;
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §14.5: leitura privada exige AAL2 de quem tem MFA; sem MFA lê normal ---'
UPDATE public.user_security SET mfa_enabled = true
 WHERE user_id = '00000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE professional_id = '10000000-0000-0000-0000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION '§14.5: AAL1 com MFA leu clientes (%)', n; END IF;
  SELECT count(*) INTO n FROM public.agendamentos
   WHERE professional_id = '10000000-0000-0000-0000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION '§14.5: AAL1 com MFA leu agendamentos (%)', n; END IF;
END $$;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal2"}', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE professional_id = '10000000-0000-0000-0000-000000000001';
  IF n < 1 THEN RAISE EXCEPTION '§14.5: AAL2 não leu os próprios clientes'; END IF;
END $$;
RESET ROLE;
UPDATE public.user_security SET mfa_enabled = false
 WHERE user_id = '00000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE professional_id = '10000000-0000-0000-0000-000000000002';
  IF n < 1 THEN RAISE EXCEPTION '§14.5: usuário sem MFA foi trancado na leitura'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §14.6: trial nasce com o estabelecimento; DELETE do negócio pausado funciona ---'
INSERT INTO auth.users (id, email)
VALUES ('00000000-0000-0000-0000-000000000003', 'sec-c@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.profissionais (id, user_id, slug, business_name, timezone)
VALUES ('10000000-0000-0000-0000-000000000003',
        '00000000-0000-0000-0000-000000000003', 'test-est-c', 'Est C', 'America/Sao_Paulo')
ON CONFLICT (id) DO NOTHING;
DO $$
DECLARE s TEXT;
BEGIN
  SELECT status INTO s FROM public.saas_subscriptions
   WHERE professional_id = '10000000-0000-0000-0000-000000000003';
  IF s IS DISTINCT FROM 'trialing' THEN
    RAISE EXCEPTION '§14.6: estabelecimento novo não nasceu em trial (status %)', s;
  END IF;
END $$;
SET session_replication_role = replica;
INSERT INTO public.servicos (id, professional_id, name, duration_minutes, price_cents, is_active)
VALUES ('20000000-0000-0000-0000-000000000003',
        '10000000-0000-0000-0000-000000000003', 'Corte C', 30, 1000, true)
ON CONFLICT (id) DO NOTHING;
SET session_replication_role = origin;
UPDATE public.saas_subscriptions
   SET status = 'canceled', current_period_end = now() - interval '1 day'
 WHERE professional_id = '10000000-0000-0000-0000-000000000003';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DELETE FROM public.profissionais
 WHERE id = '10000000-0000-0000-0000-000000000003';
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.profissionais
   WHERE id = '10000000-0000-0000-0000-000000000003';
  IF n <> 0 THEN RAISE EXCEPTION '§14.6: dono pausado não conseguiu apagar o negócio'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §15: RBAC clientes/agendamentos + dono não rebaixável (B-05) ---'
-- Equipe do estabelecimento A: 'user' (010), 'editor' (011) e
-- funcionário 'admin' (012). Dono de A é o 001 do fixture.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000000010', 'team-user@example.com'),
  ('00000000-0000-0000-0000-000000000011', 'team-editor@example.com'),
  ('00000000-0000-0000-0000-000000000012', 'team-admin@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_security (user_id, role, mfa_enabled) VALUES
  ('00000000-0000-0000-0000-000000000010', 'user', false),
  ('00000000-0000-0000-0000-000000000011', 'editor', false),
  ('00000000-0000-0000-0000-000000000012', 'admin', false)
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, mfa_enabled = false;
-- Role por tenant (20261228000000): can_write_tenant_data lê
-- team_members.role, não mais a role global de user_security.
INSERT INTO public.team_members (professional_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'admin'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000010', 'user'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011', 'editor'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000012', 'admin')
ON CONFLICT (professional_id, user_id) DO UPDATE SET role = EXCLUDED.role;
-- Linhas descartáveis do §15 (cliente/agendamento próprios, sem FK de
-- assinatura, para os DELETEs de admin/dono/service_role).
INSERT INTO public.clientes (id, professional_id, name, phone, access_code) VALUES
  ('40000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000001', 'Cliente RBAC', '(11) 97777-0010', '654321'),
  ('40000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000001', 'Cliente RBAC 2', '(11) 97777-0011', '654322'),
  ('40000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000001', 'Cliente RBAC 3', '(11) 97777-0012', '654323')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.agendamentos
  (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents, access_code)
VALUES
  ('50000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente RBAC', '(11) 97777-0010', now() + interval '20 days', now() + interval '20 days 30 minutes', 'confirmed', 'Corte A', 5000, '654321'),
  ('50000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente RBAC', '(11) 97777-0010', now() + interval '21 days', now() + interval '21 days 30 minutes', 'confirmed', 'Corte A', 5000, '654321'),
  ('50000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente RBAC', '(11) 97777-0010', now() + interval '22 days', now() + interval '22 days 30 minutes', 'confirmed', 'Corte A', 5000, '654321')
ON CONFLICT (id) DO NOTHING;

\echo '--- §15.1: role user lê e cria, mas não altera nem apaga ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000010', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE id = '40000000-0000-0000-0000-000000000010';
  IF n <> 1 THEN RAISE EXCEPTION '§15.1: user da equipe não leu cliente (%)', n; END IF;

  -- INSERT continua permitido (recepção): cliente novo entra.
  INSERT INTO public.clientes (professional_id, name, phone)
  VALUES ('10000000-0000-0000-0000-000000000001', 'Cliente criado por user', '(11) 97777-0099');

  BEGIN
    UPDATE public.clientes SET name = 'hackeado'
     WHERE id = '40000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.1: user alterou cliente';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM public.clientes
     WHERE id = '40000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.1: user apagou cliente';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE public.agendamentos SET status = 'cancelled'
     WHERE id = '50000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.1: user alterou agendamento';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM public.agendamentos
     WHERE id = '50000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.1: user apagou agendamento';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

\echo '--- §15.2: editor altera, mas não apaga ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000011', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.clientes SET name = 'Cliente RBAC editado'
   WHERE id = '40000000-0000-0000-0000-000000000010';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.2: editor não alterou cliente (%)', n; END IF;

  UPDATE public.agendamentos SET notes = 'editor ok'
   WHERE id = '50000000-0000-0000-0000-000000000010';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.2: editor não alterou agendamento (%)', n; END IF;

  BEGIN
    DELETE FROM public.clientes
     WHERE id = '40000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.2: editor apagou cliente';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    DELETE FROM public.agendamentos
     WHERE id = '50000000-0000-0000-0000-000000000010';
    RAISE EXCEPTION '§15.2: editor apagou agendamento';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

\echo '--- §15.3: funcionário admin apaga; dono altera e apaga ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000012', false);
DO $$
DECLARE n INT;
BEGIN
  DELETE FROM public.agendamentos
   WHERE id = '50000000-0000-0000-0000-000000000011';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.3: admin da equipe não apagou agendamento (%)', n; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET notes = 'dono ok'
   WHERE id = '50000000-0000-0000-0000-000000000010';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.3: dono não alterou agendamento (%)', n; END IF;

  DELETE FROM public.clientes
   WHERE id = '40000000-0000-0000-0000-000000000011';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.3: dono não apagou cliente (%)', n; END IF;
END $$;
RESET ROLE;

\echo '--- §15.4: service_role e RPC do cliente não são bloqueados ---'
-- Booking/webhook server-side: service_role altera e apaga direto.
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', 'service_role', false);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);
DO $$
DECLARE n INT;
BEGIN
  UPDATE public.agendamentos SET notes = 'service_role ok'
   WHERE id = '50000000-0000-0000-0000-000000000010';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.4: service_role não alterou agendamento (%)', n; END IF;

  DELETE FROM public.clientes
   WHERE id = '40000000-0000-0000-0000-000000000012';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '§15.4: service_role não apagou cliente (%)', n; END IF;
END $$;
RESET ROLE;
-- Cliente final logado com role 'user' cancelando pela RPC definer
-- (código de acesso): o trigger não pode travar o cancelamento.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000010', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE ok BOOLEAN;
BEGIN
  SELECT public.client_cancel_appointment(
    '50000000-0000-0000-0000-000000000012', '11977770010', '654321') INTO ok;
  IF ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION '§15.4: cancelamento do cliente via RPC falhou (%)', ok;
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);

\echo '--- §15.5: funcionário admin não rebaixa o dono (set_user_role) ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000012', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config('request.jwt.claims', '{"role":"authenticated","aal":"aal1"}', false);
DO $$
DECLARE ok BOOLEAN;
BEGIN
  SELECT public.set_user_role(
    '00000000-0000-0000-0000-000000000001', 'user') INTO ok;
  IF ok IS DISTINCT FROM false THEN
    RAISE EXCEPTION '§15.5: funcionário admin rebaixou o dono (%)', ok;
  END IF;

  SELECT public.set_user_role(
    '00000000-0000-0000-0000-000000000001', 'editor') INTO ok;
  IF ok IS DISTINCT FROM false THEN
    RAISE EXCEPTION '§15.5: funcionário admin rebaixou o dono p/ editor (%)', ok;
  END IF;

  -- Membro comum do mesmo negócio continua gerenciável.
  SELECT public.set_user_role(
    '00000000-0000-0000-0000-000000000011', 'user') INTO ok;
  IF ok IS DISTINCT FROM true THEN
    RAISE EXCEPTION '§15.5: admin não conseguiu ajustar membro comum (%)', ok;
  END IF;
END $$;
RESET ROLE;
DO $$
DECLARE r TEXT;
BEGIN
  SELECT role INTO r FROM public.user_security
   WHERE user_id = '00000000-0000-0000-0000-000000000001';
  IF r IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION '§15.5: dono não continuou admin (role %)', r;
  END IF;
  -- Restaura o editor para não vazar estado p/ seções futuras.
  UPDATE public.user_security SET role = 'editor'
   WHERE user_id = '00000000-0000-0000-0000-000000000011';
END $$;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT set_config('request.jwt.claim.role', '', false);
SELECT set_config('request.jwt.claims', '', false);


\echo 'TODOS OS TESTES DE BANCO PASSARAM'
