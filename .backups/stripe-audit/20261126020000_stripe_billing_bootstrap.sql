-- =====================================================================
-- Agendaí — Bootstrap corrigido de Billing/Payments (Stripe + Asaas)
-- 2026-11-26 · Idempotente · Aplicar no Supabase SQL Editor
-- =====================================================================
--
-- Substitui a estrutura prevista em 20260916000000_billing_and_payments.sql.
-- Diferenças principais:
--   * Stripe Connect SaaS com DIRECT CHARGES: o estabelecimento é merchant of
--     record. Não há transfer_data, on_behalf_of nem application_fee_percent.
--   * Comissão fixa da plataforma: stripe_accounts.saas_application_fee_amount
--     (centavos), aplicada em invoice.created pelo webhook.
--   * Clientes finais são Accounts v2 com configuration.customer. A referência
--     é por assinatura (customer_subscriptions.stripe_customer_account_id),
--     nunca uma coluna global em public.clientes.
--   * Nenhum dado de cartão é armazenado no Supabase.
--
-- NÃO reexecuta as migrações anteriores. NÃO remove triggers existentes.
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. TABELAS DO SaaS (cobrança da plataforma · Asaas permanece separado)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.saas_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  monthly_price_cents INT NOT NULL DEFAULT 0 CHECK (monthly_price_cents >= 0),
  annual_price_cents INT NOT NULL DEFAULT 0 CHECK (annual_price_cents >= 0),
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  trial_days INT NOT NULL DEFAULT 0 CHECK (trial_days >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.saas_plans IS
  'Planos da plataforma Agendaí (cobrança SaaS do estabelecimento, via Asaas).';

CREATE TABLE IF NOT EXISTS public.saas_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  saas_plan_id UUID NOT NULL REFERENCES public.saas_plans(id) ON DELETE RESTRICT,
  asaas_customer_id TEXT,
  asaas_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'trialing', 'active', 'past_due', 'canceled', 'expired')),
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  cancel_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  failure_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.saas_subscriptions IS
  'Assinatura SaaS do estabelecimento — fluxo Asaas, independente do Stripe.';

CREATE TABLE IF NOT EXISTS public.saas_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.saas_subscriptions(id) ON DELETE CASCADE,
  asaas_payment_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'overdue', 'refunded', 'cancelled', 'received')),
  amount_cents INT NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  billing_type TEXT,
  invoice_url TEXT,
  due_date DATE,
  paid_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.saas_payments IS 'Cobranças Asaas da assinatura SaaS.';

-- =====================================================================
-- 2. STRIPE CONNECT (Accounts v2 · merchant · direct charges)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.stripe_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL UNIQUE REFERENCES public.profissionais(id) ON DELETE CASCADE,
  stripe_account_id TEXT NOT NULL UNIQUE,
  account_status TEXT NOT NULL DEFAULT 'onboarding'
    CHECK (account_status IN ('onboarding', 'active', 'disabled', 'restricted')),
  charges_enabled BOOLEAN NOT NULL DEFAULT false,
  payouts_enabled BOOLEAN NOT NULL DEFAULT false,
  details_submitted BOOLEAN NOT NULL DEFAULT false,
  requirements JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Comissão fixa da plataforma em centavos, cobrada em cada invoice.created.
  saas_application_fee_amount INT NOT NULL DEFAULT 0 CHECK (saas_application_fee_amount >= 0),
  -- Configuração do Customer Portal criada na conta conectada (Accounts v2).
  portal_configuration_id TEXT,
  connected_at TIMESTAMPTZ,
  last_error JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stripe_accounts IS
  'Conta Connect Accounts v2 do estabelecimento (configuração merchant). Direct charges: o estabelecimento é merchant of record.';
COMMENT ON COLUMN public.stripe_accounts.saas_application_fee_amount IS
  'Comissão fixa da plataforma, em centavos, aplicada em cada fatura de assinatura via invoice.created.';
COMMENT ON COLUMN public.stripe_accounts.portal_configuration_id IS
  'ID da configuração do Customer Portal na conta conectada (escopo Accounts v2).';

-- Compatibilidade com uma eventual aplicação da migração antiga: a coluna
-- antiga de comissão percentual não é usada no modelo direct charges.
ALTER TABLE public.stripe_accounts
  ADD COLUMN IF NOT EXISTS saas_application_fee_amount INT NOT NULL DEFAULT 0
    CHECK (saas_application_fee_amount >= 0),
  ADD COLUMN IF NOT EXISTS portal_configuration_id TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- =====================================================================
-- 3. PLANOS DOS ESTABELECIMENTOS (produto recorrente no Stripe)
-- =====================================================================

ALTER TABLE public.planos
  ADD COLUMN IF NOT EXISTS periodicity TEXT NOT NULL DEFAULT 'monthly'
    CHECK (periodicity IN ('monthly', 'annually', 'custom')),
  ADD COLUMN IF NOT EXISTS stripe_product_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_price_id TEXT,
  ADD COLUMN IF NOT EXISTS requires_account BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS grace_usage_days INT NOT NULL DEFAULT 0 CHECK (grace_usage_days >= 0);

COMMENT ON COLUMN public.planos.stripe_product_id IS
  'Produto Stripe criado dentro da conta Connect do estabelecimento.';
COMMENT ON COLUMN public.planos.stripe_price_id IS
  'Preço recorrente Stripe vinculado ao plano, criado na conta Connect do estabelecimento.';

CREATE TABLE IF NOT EXISTS public.plano_servicos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES public.planos(id) ON DELETE CASCADE,
  servico_id UUID NOT NULL REFERENCES public.servicos(id) ON DELETE CASCADE,
  quantidade INT NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (plan_id, servico_id)
);

COMMENT ON TABLE public.plano_servicos IS
  'Serviços incluídos em cada ciclo de um plano do estabelecimento.';

-- =====================================================================
-- 4. ASSINATURAS DE CLIENTES FINAIS (Stripe Billing · direct charges)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.customer_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES public.planos(id) ON DELETE RESTRICT,
  -- Account v2 com configuration.customer, criada na conta do estabelecimento.
  stripe_customer_account_id TEXT,
  stripe_checkout_session_id TEXT,
  -- Nonce da tentativa de checkout atual: entra na chave de idempotência da
  -- Checkout Session para que dois cliques compartilhem a sessão, mas uma nova
  -- tentativa (após cancelamento/expiração) gere uma sessão nova.
  checkout_nonce TEXT,
  stripe_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'incomplete'
    CHECK (status IN ('incomplete', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete_expired')),
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  usage_allowed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (professional_id, client_id, plan_id)
);

COMMENT ON TABLE public.customer_subscriptions IS
  'Assinatura do cliente final em um plano do estabelecimento — espelho do Stripe (direct charges).';
COMMENT ON COLUMN public.customer_subscriptions.stripe_customer_account_id IS
  'Account v2 (configuration.customer) escopada ao estabelecimento. Nunca usar um customer global por cliente.';

-- A migração antiga criava customer global; removemos para evitar ambiguidade.
ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS stripe_customer_account_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id TEXT,
  ADD COLUMN IF NOT EXISTS checkout_nonce TEXT;
ALTER TABLE public.customer_subscriptions DROP COLUMN IF EXISTS stripe_customer_id;
ALTER TABLE public.clientes DROP COLUMN IF EXISTS stripe_customer_id;

CREATE TABLE IF NOT EXISTS public.subscription_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.customer_subscriptions(id) ON DELETE CASCADE,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL CHECK (period_end > period_start),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  allowances JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, period_start)
);

COMMENT ON COLUMN public.subscription_periods.allowances IS
  'Snapshot imutável das quantidades contratadas: {servico_uuid: quantidade}.';

CREATE TABLE IF NOT EXISTS public.subscription_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.customer_subscriptions(id) ON DELETE CASCADE,
  period_id UUID NOT NULL REFERENCES public.subscription_periods(id) ON DELETE CASCADE,
  servico_id UUID NOT NULL REFERENCES public.servicos(id) ON DELETE RESTRICT,
  appointment_id UUID NOT NULL REFERENCES public.agendamentos(id) ON DELETE RESTRICT,
  quantity INT NOT NULL DEFAULT 1 CHECK (quantity > 0),
  used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, period_id, servico_id, appointment_id)
);

COMMENT ON TABLE public.subscription_usage IS
  'Ledger de consumo de serviços dentro de um ciclo de assinatura.';

ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS customer_subscription_id UUID
    REFERENCES public.customer_subscriptions(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.agendamentos.customer_subscription_id IS
  'Assinatura que originou o agendamento, quando houver.';

-- =====================================================================
-- 5. INFRAESTRUTURA (webhooks idempotentes + transações)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.webhook_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('asaas', 'stripe')),
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  -- Payload mínimo: nunca armazenar cartão, e-mail ou telefone do cliente.
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processing', 'processed', 'failed', 'reprocessed')),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

COMMENT ON TABLE public.webhook_events IS
  'Idempotência de webhooks. UNIQUE(provider,event_id) impede processamento duplicado.';

CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('asaas', 'stripe')),
  provider_payment_id TEXT,
  professional_id UUID REFERENCES public.profissionais(id) ON DELETE SET NULL,
  subscription_type TEXT NOT NULL CHECK (subscription_type IN ('saas', 'customer')),
  subscription_id UUID,
  amount_cents INT NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  application_fee_amount INT NOT NULL DEFAULT 0 CHECK (application_fee_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'BRL' CHECK (currency = 'BRL'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'overdue', 'refunded', 'cancelled')),
  kind TEXT NOT NULL DEFAULT 'subscription' CHECK (kind IN ('subscription', 'single')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS application_fee_amount INT NOT NULL DEFAULT 0
    CHECK (application_fee_amount >= 0);

COMMENT ON TABLE public.payment_transactions IS
  'Registro unificado de movimentações para relatórios (Asaas + Stripe).';

-- Unicidade explícita ( também cobre o caso de a migração antiga ter criado
-- as tabelas sem as constraints ). Protege contra reprocessamento de webhooks.
CREATE UNIQUE INDEX IF NOT EXISTS uq_webhook_events_provider_event
  ON public.webhook_events(provider, event_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_provider_payment
  ON public.payment_transactions(provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_subscriptions_tuple
  ON public.customer_subscriptions(professional_id, client_id, plan_id);

-- =====================================================================
-- 6. ÍNDICES
-- =====================================================================

CREATE INDEX IF NOT EXISTS idx_saas_subscriptions_professional
  ON public.saas_subscriptions(professional_id);
CREATE INDEX IF NOT EXISTS idx_saas_payments_subscription
  ON public.saas_payments(subscription_id);
CREATE INDEX IF NOT EXISTS idx_plano_servicos_plan ON public.plano_servicos(plan_id);
CREATE INDEX IF NOT EXISTS idx_plano_servicos_servico ON public.plano_servicos(servico_id);
CREATE INDEX IF NOT EXISTS idx_customer_subscriptions_professional
  ON public.customer_subscriptions(professional_id);
CREATE INDEX IF NOT EXISTS idx_customer_subscriptions_client
  ON public.customer_subscriptions(client_id);
CREATE INDEX IF NOT EXISTS idx_customer_subscriptions_plan
  ON public.customer_subscriptions(plan_id);
CREATE INDEX IF NOT EXISTS idx_customer_subscriptions_customer_account
  ON public.customer_subscriptions(stripe_customer_account_id)
  WHERE stripe_customer_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscription_periods_subscription
  ON public.subscription_periods(subscription_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_subscription
  ON public.subscription_usage(subscription_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_period ON public.subscription_usage(period_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_servico ON public.subscription_usage(servico_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_appointment
  ON public.subscription_usage(appointment_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_status
  ON public.webhook_events(status) WHERE status IN ('received', 'failed');
CREATE INDEX IF NOT EXISTS idx_payment_transactions_professional
  ON public.payment_transactions(professional_id);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_sub_type
  ON public.payment_transactions(subscription_type, subscription_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_customer_subscription
  ON public.agendamentos(customer_subscription_id);
CREATE INDEX IF NOT EXISTS idx_planos_stripe_price
  ON public.planos(stripe_price_id) WHERE stripe_price_id IS NOT NULL;

-- =====================================================================
-- 7. RLS — leitura pelo dono, escrita somente via service_role no Worker
-- =====================================================================

ALTER TABLE public.saas_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public read saas_plans" ON public.saas_plans;
CREATE POLICY "public read saas_plans" ON public.saas_plans FOR SELECT TO public USING (true);

ALTER TABLE public.saas_subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read saas_subscriptions" ON public.saas_subscriptions;
CREATE POLICY "owner read saas_subscriptions" ON public.saas_subscriptions
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = saas_subscriptions.professional_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.saas_payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read saas_payments" ON public.saas_payments;
CREATE POLICY "owner read saas_payments" ON public.saas_payments
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.saas_subscriptions ss
    JOIN public.profissionais p ON p.id = ss.professional_id
    WHERE ss.id = saas_payments.subscription_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.stripe_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read stripe_accounts" ON public.stripe_accounts;
CREATE POLICY "owner read stripe_accounts" ON public.stripe_accounts
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = stripe_accounts.professional_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.plano_servicos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public read plano_servicos" ON public.plano_servicos;
CREATE POLICY "public read plano_servicos" ON public.plano_servicos FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "owner manage plano_servicos" ON public.plano_servicos;
CREATE POLICY "owner manage plano_servicos" ON public.plano_servicos
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.planos pl
    JOIN public.profissionais p ON p.id = pl.professional_id
    WHERE pl.id = plano_servicos.plan_id AND p.user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.planos pl
    JOIN public.profissionais p ON p.id = pl.professional_id
    WHERE pl.id = plano_servicos.plan_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.customer_subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read customer_subscriptions" ON public.customer_subscriptions;
CREATE POLICY "owner read customer_subscriptions" ON public.customer_subscriptions
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = customer_subscriptions.professional_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.subscription_periods ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read subscription_periods" ON public.subscription_periods;
CREATE POLICY "owner read subscription_periods" ON public.subscription_periods
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.customer_subscriptions cs
    JOIN public.profissionais p ON p.id = cs.professional_id
    WHERE cs.id = subscription_periods.subscription_id AND p.user_id = auth.uid()
  ));

ALTER TABLE public.subscription_usage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read subscription_usage" ON public.subscription_usage;
CREATE POLICY "owner read subscription_usage" ON public.subscription_usage
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.customer_subscriptions cs
    JOIN public.profissionais p ON p.id = cs.professional_id
    WHERE cs.id = subscription_usage.subscription_id AND p.user_id = auth.uid()
  ));

-- webhook_events: sem policies para anon/authenticated (somente service_role).
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "owner read payment_transactions" ON public.payment_transactions;
CREATE POLICY "owner read payment_transactions" ON public.payment_transactions
  FOR SELECT TO authenticated USING (professional_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = payment_transactions.professional_id AND p.user_id = auth.uid()
  ));

-- =====================================================================
-- 8. GRANTS
-- =====================================================================

GRANT SELECT ON public.saas_plans TO anon, authenticated;
GRANT ALL ON public.saas_plans TO service_role;
GRANT SELECT ON public.saas_subscriptions TO authenticated;
GRANT ALL ON public.saas_subscriptions TO service_role;
GRANT SELECT ON public.saas_payments TO authenticated;
GRANT ALL ON public.saas_payments TO service_role;
GRANT SELECT ON public.stripe_accounts TO authenticated;
GRANT ALL ON public.stripe_accounts TO service_role;
GRANT SELECT ON public.plano_servicos TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plano_servicos TO authenticated;
GRANT ALL ON public.plano_servicos TO service_role;
GRANT SELECT ON public.customer_subscriptions TO authenticated;
GRANT ALL ON public.customer_subscriptions TO service_role;
GRANT SELECT ON public.subscription_periods TO authenticated;
GRANT ALL ON public.subscription_periods TO service_role;
GRANT SELECT ON public.subscription_usage TO authenticated;
GRANT ALL ON public.subscription_usage TO service_role;
GRANT SELECT ON public.payment_transactions TO authenticated;
GRANT ALL ON public.payment_transactions TO service_role;
-- webhook_events: sem grants para anon/authenticated; service_role já tem ALL.

-- =====================================================================
-- 9. TRIGGERS NOVOS (os triggers existentes de agendamentos/clientes não
--    são alterados nem removidos)
-- =====================================================================

DROP TRIGGER IF EXISTS trg_rbac_write_plano_servicos ON public.plano_servicos;
CREATE TRIGGER trg_rbac_write_plano_servicos
  BEFORE INSERT OR UPDATE ON public.plano_servicos
  FOR EACH ROW EXECUTE FUNCTION public.require_editor_role();

DROP TRIGGER IF EXISTS trg_rbac_delete_plano_servicos ON public.plano_servicos;
CREATE TRIGGER trg_rbac_delete_plano_servicos
  BEFORE DELETE ON public.plano_servicos
  FOR EACH ROW EXECUTE FUNCTION public.require_admin_role();

DROP TRIGGER IF EXISTS trg_saas_plans_atualizado ON public.saas_plans;
CREATE TRIGGER trg_saas_plans_atualizado BEFORE UPDATE ON public.saas_plans
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_saas_subscriptions_atualizado ON public.saas_subscriptions;
CREATE TRIGGER trg_saas_subscriptions_atualizado BEFORE UPDATE ON public.saas_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_stripe_accounts_atualizado ON public.stripe_accounts;
CREATE TRIGGER trg_stripe_accounts_atualizado BEFORE UPDATE ON public.stripe_accounts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_customer_subscriptions_atualizado ON public.customer_subscriptions;
CREATE TRIGGER trg_customer_subscriptions_atualizado BEFORE UPDATE ON public.customer_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- =====================================================================
-- 10. RPC de consulta do portal do cliente (phone/email + código de acesso)
-- =====================================================================

CREATE OR REPLACE FUNCTION public.lookup_client_subscriptions(
  _contact TEXT,
  _code TEXT
)
RETURNS TABLE(
  id UUID,
  professional_id UUID,
  professional_business_name TEXT,
  professional_slug TEXT,
  plan_name TEXT,
  plan_price_cents INT,
  plan_periodicity TEXT,
  status TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at TIMESTAMPTZ,
  client_name TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  contact_norm TEXT := btrim(_contact);
  code_norm TEXT := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');
  is_email BOOLEAN;
  verified BOOLEAN := FALSE;
BEGIN
  IF contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6 THEN RETURN; END IF;
  IF code_norm !~ '^[0-9]{6}$' THEN RETURN; END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'sub_lookup', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_lookup', 20, interval '15 minutes') THEN RETURN; END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN; END IF;
    contact_norm := lower(contact_norm);
  ELSE
    IF contact_norm !~ '^[0-9]{10,13}$' THEN RETURN; END IF;
    IF contact_norm ~ '^55[0-9]{10,11}$' THEN contact_norm := substr(contact_norm, 3); END IF;
    IF contact_norm !~ '^[0-9]{10,11}$' THEN RETURN; END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.clientes c
    WHERE c.access_code = code_norm
      AND ((is_email AND lower(c.email) = contact_norm)
        OR (NOT is_email AND regexp_replace(c.phone, '\D', '', 'g') = contact_norm))
  ) INTO verified;

  IF NOT verified THEN RETURN; END IF;

  RETURN QUERY
    SELECT cs.id, cs.professional_id, p.business_name, p.slug,
           pl.name, pl.price_cents, pl.periodicity, cs.status,
           cs.current_period_start, cs.current_period_end, cs.cancel_at, c.name
    FROM public.customer_subscriptions cs
    JOIN public.profissionais p ON p.id = cs.professional_id
    JOIN public.planos pl ON pl.id = cs.plan_id
    JOIN public.clientes c ON c.id = cs.client_id
    WHERE c.access_code = code_norm
      AND ((is_email AND lower(c.email) = contact_norm)
        OR (NOT is_email AND regexp_replace(c.phone, '\D', '', 'g') = contact_norm))
    ORDER BY cs.created_at DESC
    LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT) TO anon, authenticated;

-- =====================================================================
-- 11. BENEFÍCIOS NO AGENDAMENTO (somente service_role / Worker)
-- =====================================================================
-- A página pública nunca decide sozinha se o cliente tem assinatura: ela envia
-- contato + código de acesso, e estas RPCs validam tudo no banco. O consumo usa
-- advisory locks por assinatura e por agenda para serializar a última utilização
-- e gravar agendamento + ledger na mesma transação.
--
-- Nenhum trigger existente de agendamentos/clientes é alterado aqui.

CREATE OR REPLACE FUNCTION public.get_subscription_benefits(
  _professional_id UUID,
  _contact TEXT,
  _code TEXT
)
RETURNS TABLE(
  subscription_id UUID,
  plan_id UUID,
  plan_name TEXT,
  service_id UUID,
  service_name TEXT,
  quantity INT,
  used INT,
  remaining INT,
  current_period_end TIMESTAMPTZ,
  status TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  contact_norm TEXT := btrim(_contact);
  code_norm TEXT := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');
  is_email BOOLEAN;
  v_client_id UUID;
BEGIN
  IF _professional_id IS NULL OR contact_norm = '' OR code_norm IS NULL
     OR length(code_norm) <> 6 OR code_norm !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;
  IF NOT public.check_contact_rate_limit('__global__', 'sub_benefits', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_benefits', 20, interval '15 minutes') THEN RETURN; END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN; END IF;
    contact_norm := lower(contact_norm);
  ELSE
    IF contact_norm !~ '^[0-9]{10,13}$' THEN RETURN; END IF;
    IF contact_norm ~ '^55[0-9]{10,11}$' THEN contact_norm := substr(contact_norm, 3); END IF;
    IF contact_norm !~ '^[0-9]{10,11}$' THEN RETURN; END IF;
  END IF;

  SELECT c.id INTO v_client_id
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND ((is_email AND lower(c.email) = contact_norm)
      OR (NOT is_email AND regexp_replace(c.phone, '\D', '', 'g') = contact_norm))
  LIMIT 1;
  IF v_client_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
    SELECT cs.id,
           pl.id,
           pl.name,
           ps.servico_id,
           s.name,
           q.quantity,
           u.used,
           greatest(q.quantity - u.used, 0)::INT,
           sp.period_end,
           cs.status
    FROM public.customer_subscriptions cs
    JOIN public.planos pl ON pl.id = cs.plan_id
    JOIN public.plano_servicos ps ON ps.plan_id = pl.id
    JOIN public.servicos s ON s.id = ps.servico_id
                          AND s.professional_id = cs.professional_id
                          AND s.is_active
    -- Usa o snapshot do período contratado, nunca a configuração atual do plano.
    JOIN LATERAL (
      SELECT sp2.id, sp2.period_end, sp2.allowances
      FROM public.subscription_periods sp2
      WHERE sp2.subscription_id = cs.id
        AND sp2.status = 'open'
        AND now() >= sp2.period_start
        AND now() < sp2.period_end + make_interval(days => pl.grace_usage_days)
      ORDER BY sp2.period_start DESC
      LIMIT 1
    ) sp ON TRUE
    LEFT JOIN LATERAL (
      SELECT CASE WHEN jsonb_exists(sp.allowances, ps.servico_id::TEXT)
                  THEN (sp.allowances ->> ps.servico_id::TEXT)::INT
                  ELSE 0 END AS quantity
    ) q ON TRUE
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(su.quantity), 0)::INT AS used
      FROM public.subscription_usage su
      WHERE su.subscription_id = cs.id
        AND su.period_id = sp.id
        AND su.servico_id = ps.servico_id
    ) u ON TRUE
    WHERE cs.professional_id = _professional_id
      AND cs.client_id = v_client_id
      AND cs.usage_allowed
      AND cs.status IN ('active', 'trialing')
      -- cancel_at é a data efetiva; canceled_at sem cancel_at é cancelamento imediato.
      AND CASE
            WHEN cs.cancel_at IS NOT NULL THEN now() < cs.cancel_at
            ELSE cs.canceled_at IS NULL
          END
      AND (cs.current_period_end IS NULL
           OR now() < cs.current_period_end + make_interval(days => pl.grace_usage_days))
      AND q.quantity > 0
    ORDER BY pl.name, s.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.book_with_subscription(
  _professional_id UUID,
  _subscription_id UUID,
  _contact TEXT,
  _code TEXT,
  _service_id UUID,
  _employee_id UUID,
  _starts_at TIMESTAMPTZ,
  _ends_at TIMESTAMPTZ,
  _client_name TEXT,
  _client_phone TEXT,
  _client_email TEXT,
  _notes TEXT
)
RETURNS TABLE(id UUID, access_code TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  contact_norm TEXT := btrim(_contact);
  code_norm TEXT := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');
  is_email BOOLEAN;
  v_client public.clientes%ROWTYPE;
  v_sub public.customer_subscriptions%ROWTYPE;
  v_plan public.planos%ROWTYPE;
  v_period public.subscription_periods%ROWTYPE;
  v_service public.servicos%ROWTYPE;
  v_allowance INT;
  v_used INT;
  v_appointment_id UUID;
  v_access_code TEXT;
BEGIN
  IF _professional_id IS NULL OR _subscription_id IS NULL OR _service_id IS NULL
     OR contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6
     OR code_norm !~ '^[0-9]{6}$'
     OR coalesce(btrim(_client_name), '') = ''
     OR _starts_at IS NULL OR _ends_at IS NULL OR _ends_at <= _starts_at
     OR _starts_at <= now() THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  IF _client_email IS NOT NULL AND btrim(_client_email) <> ''
     AND btrim(_client_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  -- Serializa consumo da assinatura e inserção na agenda desta transação.
  PERFORM pg_advisory_xact_lock(hashtext('agendai:sub:' || _subscription_id::text)::BIGINT);
  PERFORM pg_advisory_xact_lock(hashtext('agendai:agenda:' || _professional_id::text)::BIGINT);

  IF NOT public.check_contact_rate_limit('__global__', 'sub_book', 400, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_book', 20, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
    contact_norm := lower(contact_norm);
  ELSE
    IF contact_norm !~ '^[0-9]{10,13}$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
    IF contact_norm ~ '^55[0-9]{10,11}$' THEN contact_norm := substr(contact_norm, 3); END IF;
    IF contact_norm !~ '^[0-9]{10,11}$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT c.* INTO v_client
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND ((is_email AND lower(c.email) = contact_norm)
      OR (NOT is_email AND regexp_replace(c.phone, '\D', '', 'g') = contact_norm))
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;
  -- O telefone do agendamento precisa ser o mesmo do cliente autenticado.
  IF regexp_replace(coalesce(_client_phone, ''), '\D', '', 'g')
     <> regexp_replace(v_client.phone, '\D', '', 'g') THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;

  SELECT cs.* INTO v_sub
  FROM public.customer_subscriptions cs
  WHERE cs.id = _subscription_id
    AND cs.professional_id = _professional_id
    AND cs.client_id = v_client.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT pl.* INTO v_plan FROM public.planos pl WHERE pl.id = v_sub.plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;
  IF NOT v_sub.usage_allowed
     OR v_sub.status NOT IN ('active', 'trialing')
     OR (v_sub.cancel_at IS NOT NULL AND now() >= v_sub.cancel_at)
     OR (v_sub.cancel_at IS NULL AND v_sub.canceled_at IS NOT NULL)
     OR (v_sub.current_period_end IS NOT NULL
         AND now() >= v_sub.current_period_end + make_interval(days => v_plan.grace_usage_days)) THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;

  SELECT s.* INTO v_service
  FROM public.servicos s
  WHERE s.id = _service_id
    AND s.professional_id = _professional_id
    AND s.is_active;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.plano_servicos ps
    WHERE ps.plan_id = v_plan.id AND ps.servico_id = _service_id
  ) THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;
  IF _employee_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.funcionarios f
    JOIN public.servicos_funcionario sf ON sf.employee_id = f.id
    WHERE f.id = _employee_id
      AND f.professional_id = _professional_id
      AND f.is_active
      AND sf.servico_id = _service_id
  ) THEN
    RAISE EXCEPTION 'invalid_employee' USING ERRCODE = '22023';
  END IF;

  -- Se o webhook ainda não gravou o período, cria o snapshot a partir do plano.
  INSERT INTO public.subscription_periods (
    subscription_id, period_start, period_end, allowances, status
  )
  SELECT v_sub.id,
         v_sub.current_period_start,
         v_sub.current_period_end,
         coalesce((
           SELECT jsonb_object_agg(ps.servico_id::TEXT, ps.quantidade)
           FROM public.plano_servicos ps WHERE ps.plan_id = v_plan.id
         ), '{}'::jsonb),
         'open'
  WHERE v_sub.current_period_start IS NOT NULL
    AND v_sub.current_period_end IS NOT NULL
    AND v_sub.current_period_end > v_sub.current_period_start
  ON CONFLICT (subscription_id, period_start) DO NOTHING;

  SELECT sp.* INTO v_period
  FROM public.subscription_periods sp
  WHERE sp.subscription_id = v_sub.id
    AND sp.status = 'open'
    AND now() >= sp.period_start
    AND now() < sp.period_end + make_interval(days => v_plan.grace_usage_days)
  ORDER BY sp.period_start DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;

  v_allowance := coalesce((v_period.allowances ->> v_service.id::TEXT)::INT, 0);
  IF v_allowance <= 0 THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(sum(su.quantity), 0)::INT INTO v_used
  FROM public.subscription_usage su
  WHERE su.subscription_id = v_sub.id
    AND su.period_id = v_period.id
    AND su.servico_id = v_service.id;
  IF v_used >= v_allowance THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.agendamentos (
    professional_id, service_id, employee_id, starts_at, ends_at,
    client_name, client_phone, client_email, notes,
    service_snapshot_name, service_snapshot_price_cents, itens_snapshot,
    customer_subscription_id, access_code
  )
  VALUES (
    _professional_id, _service_id, _employee_id, _starts_at, _ends_at,
    btrim(_client_name), _client_phone, nullif(btrim(coalesce(_client_email, '')), ''),
    nullif(btrim(coalesce(_notes, '')), ''),
    v_service.name, 0,
    jsonb_build_array(jsonb_build_object(
      'tipo', 'servico',
      'id', v_service.id,
      'nome', v_service.name,
      'preco_cents', 0,
      'beneficio_assinatura', TRUE
    )),
    v_sub.id, NULL
  )
  RETURNING id, access_code INTO v_appointment_id, v_access_code;

  INSERT INTO public.subscription_usage (
    subscription_id, period_id, servico_id, appointment_id, quantity
  )
  VALUES (v_sub.id, v_period.id, v_service.id, v_appointment_id, 1);

  RETURN QUERY SELECT v_appointment_id, v_access_code;
END;
$$;

REVOKE ALL ON FUNCTION public.get_subscription_benefits(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_subscription_benefits(UUID, TEXT, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.book_with_subscription(
  UUID, UUID, TEXT, TEXT, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_with_subscription(
  UUID, UUID, TEXT, TEXT, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) TO service_role;

COMMIT;
