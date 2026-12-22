-- Agendaí — Cobrança do SaaS via Stripe (plataforma cobra o estabelecimento)
-- Idempotente. Aplicar no Supabase SQL Editor.
-- Planos decididos em 2026-12-21: Essencial R$ 29,90 (1 profissional),
-- Profissional R$ 59,90 (equipe ilimitada), 14 dias grátis, carência de
-- 7 dias no atraso e depois painel em leitura + página pública pausada.

BEGIN;

-- Colunas Stripe (as tabelas nasceram pensando em Asaas).
ALTER TABLE public.saas_plans ADD COLUMN IF NOT EXISTS stripe_product_id TEXT;
ALTER TABLE public.saas_plans ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;

ALTER TABLE public.saas_subscriptions ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE public.saas_subscriptions ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
ALTER TABLE public.saas_subscriptions ADD COLUMN IF NOT EXISTS past_due_since TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS saas_subscriptions_stripe_subscription_uidx
  ON public.saas_subscriptions (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;
-- Uma assinatura do SaaS por estabelecimento.
CREATE UNIQUE INDEX IF NOT EXISTS saas_subscriptions_professional_uidx
  ON public.saas_subscriptions (professional_id);

ALTER TABLE public.saas_payments ADD COLUMN IF NOT EXISTS stripe_invoice_id TEXT;
ALTER TABLE public.saas_payments ALTER COLUMN asaas_payment_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS saas_payments_stripe_invoice_uidx
  ON public.saas_payments (stripe_invoice_id)
  WHERE stripe_invoice_id IS NOT NULL;

-- RLS fechada: leitura/escrita só via servidor (service role).
ALTER TABLE public.saas_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_payments ENABLE ROW LEVEL SECURITY;

-- Seed dos planos (idempotente; não sobrescreve preço já ajustado).
INSERT INTO public.saas_plans
  (slug, name, description, monthly_price_cents, annual_price_cents, trial_days, is_active, features)
VALUES
  ('essencial', 'Essencial',
   'Para quem atende sozinho: agendamento online e página pública.',
   2990, 0, 14, true,
   '{"max_employees": 1, "items": ["1 profissional", "Agendamento online", "Página pública"]}'::jsonb),
  ('profissional', 'Profissional',
   'Para equipes: funcionários ilimitados, planos, produtos e faturamento.',
   5990, 0, 14, true,
   '{"max_employees": null, "items": ["Equipe ilimitada", "Planos e produtos", "Faturamento completo"]}'::jsonb)
ON CONFLICT (slug) DO NOTHING;

-- Trial de 14 dias para quem já existe e ainda não tem assinatura
-- (inclui a BarberShop/teste1: entra em trial na ativação, sem trava).
INSERT INTO public.saas_subscriptions
  (professional_id, saas_plan_id, status, trial_ends_at, current_period_start, current_period_end)
SELECT p.id, sp.id, 'trialing', now() + interval '14 days', now(), now() + interval '14 days'
FROM public.profissionais p
CROSS JOIN public.saas_plans sp
WHERE sp.slug = 'essencial'
  AND NOT EXISTS (
    SELECT 1 FROM public.saas_subscriptions s WHERE s.professional_id = p.id
  )
ON CONFLICT (professional_id) DO NOTHING;

-- ---------------------------------------------------------------------
-- Acesso pelo plano (espelho de src/lib/saas-entitlement.ts)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saas_access_allowed(p_professional_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN s.id IS NULL THEN false
    WHEN s.status = 'trialing' THEN COALESCE(s.trial_ends_at, now()) > now()
    WHEN s.status = 'active' THEN true
    WHEN s.status = 'past_due' THEN
      COALESCE(s.past_due_since, s.current_period_end, now() - interval '30 days')
        > now() - interval '7 days'
    WHEN s.status IN ('canceled', 'expired') THEN
      COALESCE(s.current_period_end, now()) > now()
    ELSE false
  END
  FROM (SELECT 1) one
  LEFT JOIN public.saas_subscriptions s ON s.professional_id = p_professional_id;
$$;

-- Escrita bloqueada quando o acesso pausou. Service role (webhooks,
-- servidor) e admin da plataforma nunca são bloqueados.
CREATE OR REPLACE FUNCTION public.saas_block_writes_when_paused()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_professional_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = auth.uid()) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  v_professional_id := COALESCE(
    (to_jsonb(NEW) ->> 'professional_id')::uuid,
    (to_jsonb(OLD) ->> 'professional_id')::uuid
  );
  IF v_professional_id IS NOT NULL
     AND NOT public.saas_access_allowed(v_professional_id) THEN
    RAISE EXCEPTION 'Plano do Agendaí pausado: regularize a assinatura para voltar a editar.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- Limite de funcionários do Essencial (1). Quem já tem equipe não perde
-- ninguém: só bloqueia adicionar além do limite.
CREATE OR REPLACE FUNCTION public.saas_employee_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max INT;
  v_count INT;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = auth.uid()) THEN
    RETURN NEW;
  END IF;
  SELECT (sp.features ->> 'max_employees')::int INTO v_max
  FROM public.saas_subscriptions s
  JOIN public.saas_plans sp ON sp.id = s.saas_plan_id
  WHERE s.professional_id = NEW.professional_id;
  IF v_max IS NULL THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_count
  FROM public.funcionarios WHERE professional_id = NEW.professional_id;
  IF v_count >= v_max THEN
    RAISE EXCEPTION 'O plano Essencial inclui 1 profissional. Faça upgrade para o Profissional para adicionar mais pessoas à equipe.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'servicos', 'planos', 'produtos', 'funcionarios', 'horarios',
    'bloqueios', 'clientes', 'agendamentos'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = t
           AND column_name = 'professional_id'
       ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS saas_block_writes ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER saas_block_writes BEFORE INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.saas_block_writes_when_paused()', t);
    END IF;
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS saas_employee_limit ON public.funcionarios;
CREATE TRIGGER saas_employee_limit
  BEFORE INSERT ON public.funcionarios
  FOR EACH ROW EXECUTE FUNCTION public.saas_employee_limit();

COMMIT;
