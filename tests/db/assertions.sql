-- Testes comportamentais REAIS sobre PostgreSQL descartável (nunca remoto).
-- Cada bloco falha com exceção explícita; o runner para no primeiro erro.

\echo '--- §3: lookup_client_appointments isolado por estabelecimento ---'
SET ROLE anon;
DO $$
DECLARE
  n INT;
  so_um BOOLEAN;
BEGIN
  SELECT count(*), bool_and(professional_id = '10000000-0000-0000-0000-000000000001')
    INTO n, so_um
  FROM public.lookup_client_appointments('11999990000', '123456', '10000000-0000-0000-0000-000000000001');
  IF n <> 1 OR NOT coalesce(so_um, false) THEN
    RAISE EXCEPTION '§3: consulta de A retornou % linhas (esperado 1, só de A)', n;
  END IF;

  SELECT count(*), bool_and(professional_id = '10000000-0000-0000-0000-000000000002')
    INTO n, so_um
  FROM public.lookup_client_appointments('11999990000', '123456', '10000000-0000-0000-0000-000000000002');
  IF n <> 1 OR NOT coalesce(so_um, false) THEN
    RAISE EXCEPTION '§3: consulta de B retornou % linhas (esperado 1, só de B)', n;
  END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11999990000', '123456', NULL);
  IF n <> 0 THEN RAISE EXCEPTION '§3: sem estabelecimento deveria retornar 0 (retornou %)', n; END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11999990000', '123456', '99999999-0000-0000-0000-000000000000');
  IF n <> 0 THEN RAISE EXCEPTION '§3: estabelecimento inexistente retornou %', n; END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11999990000', '000000', '10000000-0000-0000-0000-000000000001');
  IF n <> 0 THEN RAISE EXCEPTION '§3: código errado retornou %', n; END IF;

  SELECT count(*) INTO n FROM public.lookup_client_appointments('11000000000', '123456', '10000000-0000-0000-0000-000000000001');
  IF n <> 0 THEN RAISE EXCEPTION '§3: contato de outro cliente retornou %', n; END IF;
END $$;
RESET ROLE;

\echo '--- §2.3: marcador de sessão falsificado não autoriza escrita financeira ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) AS jwt_owner;
SELECT set_config('agendai.subscription_booking', 'on', false) AS guc_falsificado;
DO $$
BEGIN
  BEGIN
    UPDATE public.agendamentos SET covered_amount_cents = 999
     WHERE id = '50000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION '§2.3: covered_amount_cents foi alterado por authenticated com GUC falsificado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.agendamentos SET billing_source = 'subscription'
     WHERE id = '50000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION '§2.3: billing_source foi alterado por authenticated com GUC falsificado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.agendamentos SET customer_subscription_id = '60000000-0000-0000-0000-000000000001'
     WHERE id = '50000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION '§2.3: customer_subscription_id foi alterado por authenticated com GUC falsificado';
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

\echo '--- §4/§5: prepara agendamentos e reservas de teste ---'
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('50000000-0000-0000-0000-000000000001'::uuid, now() + interval '2 days',   '80000000-0000-0000-0000-000000000001'::uuid),
      ('50000000-0000-0000-0000-000000000003'::uuid, now() + interval '2 hours',  '80000000-0000-0000-0000-000000000003'::uuid),
      ('50000000-0000-0000-0000-000000000004'::uuid, now() + interval '3 days',   '80000000-0000-0000-0000-000000000004'::uuid),
      ('50000000-0000-0000-0000-000000000005'::uuid, now() + interval '4 days',   '80000000-0000-0000-0000-000000000005'::uuid),
      ('50000000-0000-0000-0000-000000000006'::uuid, now() + interval '5 days',   '80000000-0000-0000-0000-000000000006'::uuid)
    ) v(id, starts_at, usage_id)
  LOOP
    PERFORM set_config('session_replication_role', 'replica', true);
    -- A1 já existe na fixture; as demais são criadas aqui.
    INSERT INTO public.agendamentos
      (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents, access_code)
    VALUES
      (r.id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', r.starts_at, r.starts_at + interval '30 minutes', 'confirmed', 'Corte A', 5000, '123456')
    ON CONFLICT (id) DO NOTHING;
    PERFORM set_config('session_replication_role', 'origin', true);
    PERFORM set_config('agendai.subscription_booking', 'on', true);
    UPDATE public.agendamentos SET customer_subscription_id = '60000000-0000-0000-0000-000000000001' WHERE id = r.id;
    PERFORM set_config('agendai.subscription_booking', 'off', true);
    INSERT INTO public.subscription_usage (id, subscription_id, period_id, servico_id, appointment_id, quantity, status)
    VALUES (r.usage_id, '60000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', r.id, 1, 'reserved')
    ON CONFLICT (id) DO NOTHING;
  END LOOP;
END $$;

-- Estado compartilhado entre blocos (temp table dura toda a sessão psql).
CREATE TEMP TABLE IF NOT EXISTS test_state (k TEXT PRIMARY KEY, v TEXT);

\echo '--- §5.1: cancelamento pelo cliente com antecedência libera o crédito ---'
SET ROLE anon;
SELECT public.client_cancel_appointment('50000000-0000-0000-0000-000000000001', '11999990000', '123456', '10000000-0000-0000-0000-000000000001') AS cancelou_cedo;
RESET ROLE;
DO $$
DECLARE st TEXT; reason TEXT; released TIMESTAMPTZ;
BEGIN
  SELECT status, release_reason, released_at INTO st, reason, released
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000001';
  IF st <> 'released' OR reason <> 'client_early_cancel' THEN
    RAISE EXCEPTION '§5.1: esperado released/client_early_cancel, obtido %/%', st, reason;
  END IF;
  INSERT INTO test_state VALUES ('released_at', released::text);
END $$;

\echo '--- §4: reexecução do cancelamento é idempotente ---'
SET ROLE anon;
SELECT public.client_cancel_appointment('50000000-0000-0000-0000-000000000001', '11999990000', '123456', '10000000-0000-0000-0000-000000000001') AS cancelou_de_novo;
RESET ROLE;
DO $$
DECLARE st TEXT; released TIMESTAMPTZ; before TEXT;
BEGIN
  SELECT v INTO before FROM test_state WHERE k = 'released_at';
  SELECT status, released_at INTO st, released
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000001';
  IF st <> 'released' OR released::text <> before THEN
    RAISE EXCEPTION '§4: reexecução alterou a reserva (% / %)', st, released;
  END IF;
END $$;

\echo '--- §5.1: cancelamento tardio (< 24h) consome o crédito ---'
SET ROLE anon;
SELECT public.client_cancel_appointment('50000000-0000-0000-0000-000000000003', '11999990000', '123456', '10000000-0000-0000-0000-000000000001') AS cancelou_tarde;
RESET ROLE;
DO $$
DECLARE st TEXT; reason TEXT;
BEGIN
  SELECT status, release_reason INTO st, reason
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000003';
  IF st <> 'consumed' OR reason <> 'client_late_cancel' THEN
    RAISE EXCEPTION '§5.1: esperado consumed/client_late_cancel, obtido %/%', st, reason;
  END IF;
END $$;

\echo '--- §5.2: cancelamento pelo estabelecimento devolve o crédito ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
UPDATE public.agendamentos SET status = 'cancelled' WHERE id = '50000000-0000-0000-0000-000000000004';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DO $$
DECLARE st TEXT; reason TEXT;
BEGIN
  SELECT status, release_reason INTO st, reason
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000004';
  IF st <> 'released' OR reason <> 'establishment_cancel' THEN
    RAISE EXCEPTION '§5.2: esperado released/establishment_cancel, obtido %/%', st, reason;
  END IF;
END $$;

\echo '--- §5.1: não comparecimento consome (política padrão) ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
UPDATE public.agendamentos SET status = 'no_show' WHERE id = '50000000-0000-0000-0000-000000000005';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DO $$
DECLARE st TEXT; reason TEXT;
BEGIN
  SELECT status, release_reason INTO st, reason
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000005';
  IF st <> 'consumed' OR reason <> 'no_show' THEN
    RAISE EXCEPTION '§5.1: esperado consumed/no_show, obtido %/%', st, reason;
  END IF;
END $$;

\echo '--- §4: conclusão consome o crédito ---'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
UPDATE public.agendamentos SET status = 'completed' WHERE id = '50000000-0000-0000-0000-000000000006';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DO $$
DECLARE st TEXT; reason TEXT;
BEGIN
  SELECT status, release_reason INTO st, reason
    FROM public.subscription_usage WHERE id = '80000000-0000-0000-0000-000000000006';
  IF st <> 'consumed' OR reason <> 'completed' THEN
    RAISE EXCEPTION '§4: esperado consumed/completed, obtido %/%', st, reason;
  END IF;
END $$;

\echo '--- §9: grace_usage_days vem do snapshot da assinatura ---'
DO $$
DECLARE g INT;
BEGIN
  SELECT grace_usage_days INTO g FROM public.subscription_periods
   WHERE id = '70000000-0000-0000-0000-000000000001';
  IF g <> 3 THEN RAISE EXCEPTION '§9: período deveria herdar grace=3 do snapshot (obtido %)', g; END IF;
END $$;

\echo '--- §9: reserva em período expirado é bloqueada; dentro da tolerância, não ---'
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, grace_usage_days)
VALUES
  ('70000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000001', now() - interval '40 days', now() - interval '10 days', '{"20000000-0000-0000-0000-000000000001": 5}'::jsonb, 0),
  ('70000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000001', now() - interval '35 days', now() - interval '1 day', '{"20000000-0000-0000-0000-000000000001": 5}'::jsonb, 3);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.subscription_usage (subscription_id, period_id, servico_id, appointment_id, quantity)
    VALUES ('60000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 1);
    RAISE EXCEPTION '§9: reserva em período expirado foi permitida';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  -- Período expirado há 1 dia, grace 3: ainda dentro da tolerância.
  INSERT INTO public.subscription_usage (subscription_id, period_id, servico_id, appointment_id, quantity)
  VALUES ('60000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 1);
END $$;

\echo '--- §5.3: reagendar para fora da janela do período é bloqueado ---'
DO $$
BEGIN
  BEGIN
    UPDATE public.agendamentos SET starts_at = now() + interval '60 days', ends_at = now() + interval '60 days 30 minutes'
     WHERE id = '50000000-0000-0000-0000-000000000006';
    RAISE EXCEPTION '§5.3: reagendamento para fora do período foi permitido';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
END $$;

\echo '--- §7: atraso de pagamento durante a tolerância só usa ciclo já pago ---'
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, status)
VALUES
  -- ciclo pago que acabou de terminar
  ('70000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000001', now() - interval '30 days', now() - interval '1 hour', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 'open'),
  -- ciclo novo ainda NÃO pago (allowance diferente para provar qual foi usado)
  ('70000000-0000-0000-0000-000000000005', '60000000-0000-0000-0000-000000000001', now(), now() + interval '30 days', '{"20000000-0000-0000-0000-000000000001": 9}'::jsonb, 'open');
UPDATE public.customer_subscriptions
   SET status = 'past_due', usage_allowed = false, current_period_start = now(), current_period_end = now() + interval '30 days'
 WHERE id = '60000000-0000-0000-0000-000000000001';
SET ROLE service_role;
DO $$
DECLARE q INT;
BEGIN
  SELECT max(quantity) INTO q
  FROM public.get_subscription_benefits('10000000-0000-0000-0000-000000000001', '11999990000', '123456');
  IF q IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '§7: durante a tolerância deveria usar o ciclo pago (2), obtido %', q;
  END IF;
END $$;
RESET ROLE;
-- Tolerância vencida (3 dias): nenhum benefício não pago pode ser usado.
UPDATE public.customer_subscriptions
   SET current_period_start = now() - interval '10 days'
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

\echo '--- §11: estornos/disputas isolados por estabelecimento e sem DELETE ---'
INSERT INTO public.subscription_refunds
  (professional_id, stripe_refund_id, stripe_account_id, amount_cents, status)
VALUES
  ('10000000-0000-0000-0000-000000000001', 're_test_1', 'acct_test', 1500, 'succeeded');
INSERT INTO public.billing_disputes
  (professional_id, stripe_dispute_id, stripe_account_id, amount_cents, status)
VALUES
  ('10000000-0000-0000-0000-000000000001', 'dp_test_1', 'acct_test', 5000, 'needs_response');

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.subscription_refunds', 'SELECT')
     OR has_table_privilege('anon', 'public.billing_disputes', 'SELECT') THEN
    RAISE EXCEPTION '§11: anon não deveria ler estornos/disputas';
  END IF;
  IF has_table_privilege('service_role', 'public.subscription_refunds', 'DELETE')
     OR has_table_privilege('service_role', 'public.billing_disputes', 'DELETE') THEN
    RAISE EXCEPTION '§11: registro contábil não pode ter DELETE';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE r INT; d INT;
BEGIN
  SELECT count(*) INTO r FROM public.subscription_refunds;
  SELECT count(*) INTO d FROM public.billing_disputes;
  IF r <> 1 OR d <> 1 THEN
    RAISE EXCEPTION '§11: dono do estabelecimento deveria ver 1/1 (obtido %/%)', r, d;
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
DO $$
DECLARE r INT; d INT;
BEGIN
  SELECT count(*) INTO r FROM public.subscription_refunds;
  SELECT count(*) INTO d FROM public.billing_disputes;
  IF r <> 0 OR d <> 0 THEN
    RAISE EXCEPTION '§11: outro estabelecimento viu %/% (esperado 0/0)', r, d;
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

\echo '--- §10: troca de plano agendada é isolada e sem DELETE ---'
INSERT INTO public.subscription_plan_changes
  (professional_id, customer_subscription_id, from_plan_id, to_plan_id, status, direction)
VALUES
  ('10000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
   'scheduled', 'change');
DO $$
BEGIN
  IF has_table_privilege('service_role', 'public.subscription_plan_changes', 'DELETE') THEN
    RAISE EXCEPTION '§10: histórico de troca de plano não pode ter DELETE';
  END IF;
  IF has_table_privilege('anon', 'public.subscription_plan_changes', 'SELECT') THEN
    RAISE EXCEPTION '§10: anon não deveria ler trocas de plano';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='customer_subscriptions'
      AND column_name IN ('pending_plan_id','pending_plan_effective_at')
    GROUP BY table_name HAVING count(*) = 2
  ) THEN
    RAISE EXCEPTION '§10: colunas de troca pendente ausentes';
  END IF;
END $$;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.subscription_plan_changes;
  IF n <> 1 THEN RAISE EXCEPTION '§10: dono deveria ver 1 troca (viu %)', n; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM public.subscription_plan_changes;
  IF n <> 0 THEN RAISE EXCEPTION '§10: outro estabelecimento viu % trocas', n; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

\echo '--- §13: benefícios do cliente (reservado/consumido/disponível) ---'
-- Novo cliente/assinatura limpos para provar a contagem do ledger.
INSERT INTO public.clientes (id, professional_id, name, phone, access_code)
VALUES ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Cliente C', '(11) 98888-7777', '654321');
INSERT INTO public.customer_subscriptions (id, professional_id, client_id, plan_id, status, contracted_allowances)
VALUES ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', 'active', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb);
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, status)
VALUES ('70000000-0000-0000-0000-000000000006', '60000000-0000-0000-0000-000000000002', now() - interval '1 day', now() + interval '29 days', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 'open');
INSERT INTO public.subscription_usage (subscription_id, period_id, servico_id, appointment_id, quantity, status)
VALUES ('60000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 1, 'reserved');
SET ROLE anon;
DO $$
DECLARE q INT; u INT; r INT; rem INT; n INT;
BEGIN
  SELECT quantity, used, reserved, remaining INTO q, u, r, rem
  FROM public.lookup_client_benefits('10000000-0000-0000-0000-000000000001', '11988887777', '654321');
  IF q IS NULL THEN RAISE EXCEPTION '§13: nenhum benefício retornado'; END IF;
  IF q <> 2 OR u <> 0 OR r <> 1 OR rem <> 1 THEN
    RAISE EXCEPTION '§13: esperado q=2 u=0 r=1 rem=1, obtido q=% u=% r=% rem=%', q, u, r, rem;
  END IF;
  SELECT count(*) INTO n
  FROM public.lookup_client_benefits('10000000-0000-0000-0000-000000000002', '11988887777', '654321');
  IF n <> 0 THEN RAISE EXCEPTION '§13: outro estabelecimento retornou % linhas', n; END IF;
END $$;
RESET ROLE;

\echo '--- §13: aceite da política registrado no agendamento ---'
INSERT INTO public.agendamentos
  (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents)
VALUES
  ('50000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', now() + interval '90 days', now() + interval '90 days 30 minutes', 'confirmed', 'Corte A', 5000);
DO $$
DECLARE v TEXT; d TIMESTAMPTZ;
BEGIN
  SELECT policy_version, policy_accepted_at INTO v, d
  FROM public.agendamentos WHERE id = '50000000-0000-0000-0000-000000000099';
  IF v IS NULL OR d IS NULL THEN RAISE EXCEPTION '§13: aceite da política não registrado'; END IF;
  IF v <> 'v1:cancel=24h;late=consume;noshow=consume' THEN
    RAISE EXCEPTION '§13: versão da política inesperada: %', v;
  END IF;
END $$;

\echo 'TODOS OS TESTES DE BANCO PASSARAM'
