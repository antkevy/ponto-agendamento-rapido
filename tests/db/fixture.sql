-- Fixture dos testes de banco. Só roda em banco descartável (o runner recria
-- o schema antes). Dois estabelecimentos com MESMO contato e MESMO código de
-- acesso, para provar o isolamento entre tenants.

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
  (id, user_id, slug, business_name, timezone, cancellation_window_hours, late_cancel_policy)
VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'test-est-a', 'Est A', 'America/Sao_Paulo', 24, 'consume'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'test-est-b', 'Est B', 'America/Sao_Paulo', 24, 'consume');

INSERT INTO public.servicos (id, professional_id, name, duration_minutes, price_cents, is_active)
VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Corte A', 30, 5000, true),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Corte B', 30, 7000, true);

INSERT INTO public.planos (id, professional_id, name, price_cents, is_active)
VALUES
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Plano A', 5000, true),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Plano B', 7000, true);

-- Mesmo telefone e MESMO access_code nos dois estabelecimentos.
INSERT INTO public.clientes (id, professional_id, name, phone, access_code)
VALUES
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', '123456'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Cliente B', '(11) 99999-0000', '123456');

-- Agendamentos futuros (mesmo contato e MESMO código nos dois tenants).
INSERT INTO public.agendamentos
  (id, professional_id, service_id, client_name, client_phone, starts_at, ends_at, status, service_snapshot_name, service_snapshot_price_cents, access_code)
VALUES
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Cliente A', '(11) 99999-0000', now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'Corte A', 5000, '123456'),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'Cliente B', '(11) 99999-0000', now() + interval '2 days', now() + interval '2 days 30 minutes', 'confirmed', 'Corte B', 7000, '123456');

-- Assinatura ativa do cliente A com snapshot de 2 usos e tolerância de 3 dias.
INSERT INTO public.customer_subscriptions
  (id, professional_id, client_id, plan_id, status, contracted_allowances, contracted_grace_usage_days)
VALUES
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'active', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 3);

-- Período vigente (grace_usage_days vem do snapshot pelo trigger).
INSERT INTO public.subscription_periods (id, subscription_id, period_start, period_end, allowances, status)
VALUES
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', now() - interval '1 day', now() + interval '29 days', '{"20000000-0000-0000-0000-000000000001": 2}'::jsonb, 'open');

COMMIT;
