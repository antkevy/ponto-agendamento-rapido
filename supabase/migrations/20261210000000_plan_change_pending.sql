-- =====================================================================
-- Agendaí — troca de plano controlada (agendada para a próxima renovação).
-- Seção §10 da segunda revisão. Aditiva/corretiva.
-- =====================================================================
--
-- O Customer Portal NÃO altera mais o preço (subscription_update desabilitado).
-- A troca acontece por POST /api/stripe/plan-change:
--   1. credencial do cliente (contato + código) validada no servidor;
--   2. plano destino validado (mesmo estabelecimento, ativo, com price);
--   3. o Stripe é atualizado PRIMEIRO (proration_behavior=none: o novo preço
--      vale na próxima fatura, sem cobrança imediata);
--   4. só então o banco local registra a troca pendente;
--   5. no início do novo ciclo (syncPeriod), quando o preço ativo no Stripe
--      confere com o plano pendente, o snapshot novo é aplicado e a troca vira
--      histórico 'applied'.
--
-- Upgrade com cobrança proporcional imediata NÃO está habilitado nesta etapa.

BEGIN;

ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS pending_plan_id UUID REFERENCES public.planos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pending_plan_effective_at TIMESTAMPTZ;

-- A aplicação da troca precisa atualizar plan_id e limpar o pendente.
GRANT UPDATE (plan_id, pending_plan_id, pending_plan_effective_at)
  ON TABLE public.customer_subscriptions TO service_role;

CREATE TABLE IF NOT EXISTS public.subscription_plan_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE RESTRICT,
  customer_subscription_id UUID NOT NULL
    REFERENCES public.customer_subscriptions(id) ON DELETE RESTRICT,
  from_plan_id UUID REFERENCES public.planos(id) ON DELETE SET NULL,
  to_plan_id UUID REFERENCES public.planos(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CONSTRAINT chk_subscription_plan_changes_status
    CHECK (status IN ('scheduled', 'applied', 'canceled', 'failed')),
  direction TEXT
    CONSTRAINT chk_subscription_plan_changes_direction
    CHECK (direction IN ('upgrade', 'downgrade', 'change')),
  stripe_subscription_id TEXT,
  effective_at TIMESTAMPTZ,
  applied_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_plan_changes_sub
  ON public.subscription_plan_changes(customer_subscription_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscription_plan_changes_pro
  ON public.subscription_plan_changes(professional_id, created_at DESC);

ALTER TABLE public.subscription_plan_changes ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'subscription_plan_changes'
      AND policyname = 'owner read subscription_plan_changes'
  ) THEN
    CREATE POLICY "owner read subscription_plan_changes" ON public.subscription_plan_changes
      FOR SELECT TO authenticated
      USING (public.is_owner_of_professional(professional_id));
  END IF;
END $$;

REVOKE ALL ON TABLE public.subscription_plan_changes
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.subscription_plan_changes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.subscription_plan_changes TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.subscription_plan_changes'::regclass
      AND tgname = 'trg_subscription_plan_changes_updated_at' AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_subscription_plan_changes_updated_at
      BEFORE UPDATE ON public.subscription_plan_changes
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

COMMIT;
