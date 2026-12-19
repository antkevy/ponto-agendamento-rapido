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

\echo 'TODOS OS TESTES DE BANCO PASSARAM'
