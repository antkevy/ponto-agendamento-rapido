-- =====================================================================
-- Agendaí — controle de estornos e disputas (chargebacks).
-- Seção §11 da segunda revisão. Aditiva/corretiva.
-- =====================================================================
--
-- Princípios:
--   * O histórico de benefícios NUNCA é apagado por um estorno: a tabela
--     registra o evento financeiro; o ledger de uso permanece intacto.
--   * Um estorno só é marcado como concluído a partir do estado confirmado
--     pelo Stripe (eventos refund.* / charge.refunded), nunca porque a
--     solicitação foi enviada.
--   * Idempotência pelo id único do Stripe (UNIQUE + upsert ignore-duplicates).
--   * Disputa aberta sinaliza a assinatura para análise (billing_review_required)
--     e segura novas utilizações até decisão administrativa.

BEGIN;

CREATE TABLE IF NOT EXISTS public.subscription_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE RESTRICT,
  client_id UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  customer_subscription_id UUID REFERENCES public.customer_subscriptions(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES public.agendamentos(id) ON DELETE SET NULL,
  payment_transaction_id UUID REFERENCES public.payment_transactions(id) ON DELETE SET NULL,
  -- Referências do pagamento original e do estorno no Stripe.
  original_payment_intent TEXT,
  original_charge_id TEXT,
  stripe_refund_id TEXT NOT NULL UNIQUE,
  stripe_account_id TEXT NOT NULL,
  amount_cents INT NOT NULL CONSTRAINT chk_subscription_refunds_amount CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'brl',
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'requested'
    CONSTRAINT chk_subscription_refunds_status
    CHECK (status IN ('requested', 'pending', 'succeeded', 'failed', 'canceled')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_refunds_professional
  ON public.subscription_refunds(professional_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscription_refunds_subscription
  ON public.subscription_refunds(customer_subscription_id)
  WHERE customer_subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscription_refunds_payment
  ON public.subscription_refunds(original_payment_intent)
  WHERE original_payment_intent IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.billing_disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE RESTRICT,
  customer_subscription_id UUID REFERENCES public.customer_subscriptions(id) ON DELETE SET NULL,
  payment_transaction_id UUID REFERENCES public.payment_transactions(id) ON DELETE SET NULL,
  stripe_dispute_id TEXT NOT NULL UNIQUE,
  stripe_charge_id TEXT,
  stripe_account_id TEXT NOT NULL,
  amount_cents INT NOT NULL CONSTRAINT chk_billing_disputes_amount CHECK (amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'brl',
  reason TEXT,
  status TEXT NOT NULL,
  evidence_due_by TIMESTAMPTZ,
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  outcome TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_disputes_professional
  ON public.billing_disputes(professional_id, opened_at DESC);

-- Sinalização administrativa na assinatura (disputa aberta).
ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS billing_review_required BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.subscription_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_disputes ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='subscription_refunds' AND policyname='owner read subscription_refunds') THEN
    CREATE POLICY "owner read subscription_refunds" ON public.subscription_refunds
      FOR SELECT TO authenticated
      USING (public.is_owner_of_professional(professional_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='billing_disputes' AND policyname='owner read billing_disputes') THEN
    CREATE POLICY "owner read billing_disputes" ON public.billing_disputes
      FOR SELECT TO authenticated
      USING (public.is_owner_of_professional(professional_id));
  END IF;
END $$;

-- Escrita é exclusivamente do Worker (service_role). Sem DELETE para ninguém:
-- é registro contábil.
REVOKE ALL ON TABLE public.subscription_refunds FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.subscription_refunds TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.subscription_refunds TO service_role;

REVOKE ALL ON TABLE public.billing_disputes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.billing_disputes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.billing_disputes TO service_role;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.subscription_refunds'::regclass AND tgname='trg_subscription_refunds_updated_at' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_subscription_refunds_updated_at BEFORE UPDATE ON public.subscription_refunds
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.billing_disputes'::regclass AND tgname='trg_billing_disputes_updated_at' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_billing_disputes_updated_at BEFORE UPDATE ON public.billing_disputes
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

COMMIT;
