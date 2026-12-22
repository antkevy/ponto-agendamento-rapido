-- Fixture dos testes de banco. Só roda em banco descartável (o runner recria
-- o schema antes). Dois estabelecimentos com o MESMO contato, para provar o
-- isolamento entre tenants.
--
-- Adaptado ao schema da main (18/12/2026): a versão anterior veio dos PRs
-- #1/#2 não mergeados e referenciava colunas que nunca existiram na main
-- (profissionais.cancellation_window_hours / late_cancel_policy e
-- customer_subscriptions.contracted_grace_usage_days). Na main a janela de
-- cancelamento do cliente é fixa em 24h (client_cancel_appointment) e a
-- tolerância de uso é planos.grace_usage_days. Os códigos de acesso dos
-- agendamentos são diferentes por estabelecimento porque, na main,
-- lookup_client_appointments(contact, code) descobre o tenant pelo código;
-- com o mesmo código nos dois, a escolha seria ambígua (o escopo explícito
-- por estabelecimento era justamente o que o PR adicionava).

BEGIN;
SET LOCAL search_path = public;
-- Carga como superusuário: desliga triggers de RBAC/negócio só nesta carga.
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (id) VALUES
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');

-- Sessão em conformidade (a RLS restritiva exige linha em user_security).
INSERT INTO public.user_security (user_id, role, mfa_enabled) VALUES
  ('00000000-0000-0000-0000-000000000001', 'admin', false),
  ('00000000-0000-0000-0000-000000000002', 'admin', false);

INSERT INTO public.profissionais
  (id, user_id, slug, business_name, timezone)
VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'test-est-a', 'Est A', 'America/Sao_Paulo'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'test-est-b', 'Est B', 'America/Sao_Paulo');

INSERT INTO public.servicos (id, professional_id, name, duration_minutes, price_cents, is_active)
VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Corte A', 30, 5000, true),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Corte B', 30, 7000, true);

-- grace_usage_days: tolerância de 3 dias no plano A (fonte na main).
INSERT INTO public.planos (id, professional_id, name, price_cents, is_active, grace_usage_days)
VALUES
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Plano A', 5000, true, 3),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Plano B', 7000, true, 0);

-- Mesmo telefone nos dois estabelecimentos.
INSERT INTO public.clientes (id, professional_id, name, phone, access_code)
VALUES
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', '123456'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Cliente B', '(11) 99999-0000', '123456');

-- Agendamentos futuros (mesmo contato; código de acesso por estabelecimento).
INSERT INTO public.agendamentos
  (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents, access_code)
VALUES
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'Corte A', 5000, '123456'),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Cliente B', '(11) 99999-0000', now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'Corte B', 7000, '222222');

-- Assinatura ativa do cliente A com snapshot de 2 usos. usage_allowed=true e
-- período corrente preenchido: get_subscription_benefits exige os dois.
INSERT INTO public.customer_subscriptions
  (id, professional_id, client_id, plan_id, status, contracted_allowances, usage_allowed, current_period_start, current_period_end)
VALUES
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'active', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, true, now() - interval '1 day', now() + interval '29 days');

-- Período vigente.
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, status)
VALUES
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', now() - interval '1 day', now() + interval '29 days', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 'open');

-- Trial SaaS dos profissionais do fixture: sem assinatura, os triggers
-- de pausa (20261221235900+) bloqueiam as escritas do dono nos testes.
INSERT INTO public.saas_subscriptions
  (professional_id, saas_plan_id, status, trial_ends_at,
   current_period_start, current_period_end)
SELECT p.id, sp.id, 'trialing', now() + interval '14 days',
       now(), now() + interval '14 days'
FROM public.profissionais p
CROSS JOIN public.saas_plans sp
WHERE sp.slug = 'essencial'
  AND p.id IN ('10000000-0000-0000-0000-000000000001',
               '10000000-0000-0000-0000-000000000002')
ON CONFLICT (professional_id) DO NOTHING;

COMMIT;
