-- Zodyn — bugs médios/baixos da auditoria (2026-12-28). Idempotente.
--
-- 1) Realtime: o painel assina postgres_changes em agendamentos,
--    pedidos e payment_transactions (src/components/app-shell.tsx),
--    mas nenhuma migração colocava as tabelas na publication
--    supabase_realtime — sem isso o Realtime nunca entrega evento e
--    a notificação só aparece no refetch. REPLICA IDENTITY FULL para
--    o filtro professional_id valer também em UPDATE/DELETE (sem ela
--    o DELETE só carrega a PK e o filtro não casa).
-- 2) Push do dono x cliente: o índice único era só (endpoint), então
--    o mesmo aparelho como dono (agendamento_id NULL) e como cliente
--    se apagavam — quem assinava por último roubava a linha e o outro
--    parava de receber. Chave passa a ser
--    (endpoint, professional_id, agendamento_id) NULLS NOT DISTINCT.
-- 3) Preço SaaS: mensal sempre > 0; anual 0 = não oferecido, ou um
--    preço real (>= R$ 1,00). Fecha o latente de checkout anual a R$ 0
--    e de preço mensal zerado por edição manual.

BEGIN;

-- 1) Realtime ------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agendamentos', 'pedidos', 'payment_transactions']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
      IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
         AND NOT EXISTS (
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = t
         ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END IF;
  END LOOP;
END $$;

-- 2) Push: chave por papel ----------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.push_subscriptions') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.push_subscriptions_endpoint_uidx;
    CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_scope_uidx
      ON public.push_subscriptions (endpoint, professional_id, agendamento_id)
      NULLS NOT DISTINCT;
  END IF;
END $$;

-- 3) Preços SaaS ----------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.saas_plans') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'saas_plans_monthly_price_positive'
        AND conrelid = 'public.saas_plans'::regclass
    ) THEN
      ALTER TABLE public.saas_plans
        ADD CONSTRAINT saas_plans_monthly_price_positive
        CHECK (monthly_price_cents > 0);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'saas_plans_annual_price_not_offered_or_real'
        AND conrelid = 'public.saas_plans'::regclass
    ) THEN
      ALTER TABLE public.saas_plans
        ADD CONSTRAINT saas_plans_annual_price_not_offered_or_real
        CHECK (annual_price_cents = 0 OR annual_price_cents >= 100);
    END IF;
  END IF;
END $$;

COMMIT;
