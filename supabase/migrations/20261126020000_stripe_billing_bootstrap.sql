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

ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS stripe_customer_account_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id TEXT,
  ADD COLUMN IF NOT EXISTS checkout_nonce TEXT,
  -- Snapshot imutável dos serviços contratados no momento do checkout.
  -- É a única fonte para criar subscription_periods: nunca a configuração
  -- atual de plano_servicos (que pode ter mudado depois da contratação).
  ADD COLUMN IF NOT EXISTS contracted_allowances JSONB;

COMMENT ON COLUMN public.customer_subscriptions.contracted_allowances IS
  'Snapshot {servico_uuid: quantidade} capturado no checkout. Base do período contratado.';

-- A constraint chk_contracted_allowances_valid é adicionada após a criação
-- de public.is_valid_allowance_map abaixo.

-- A migração antiga criava um customer global. Em vez de descartar dados,
-- renomeia a coluna para legacy_stripe_customer_id. O código novo usa
-- stripe_customer_account_id (Account v2 escopada ao estabelecimento).
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['clientes', 'customer_subscriptions'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t
        AND column_name = 'stripe_customer_id'
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = t
          AND column_name = 'legacy_stripe_customer_id'
      ) THEN
        EXECUTE format(
          'ALTER TABLE public.%I RENAME COLUMN stripe_customer_id TO legacy_stripe_customer_id',
          t
        );
        RAISE NOTICE 'public.%: stripe_customer_id renomeada para legacy_stripe_customer_id (dados preservados).', t;
      ELSE
        -- Caso raro: as duas colunas existem. Copia o legado sem sobrescrever
        -- um valor já migrado e só então remove a coluna antiga.
        EXECUTE format(
          'UPDATE public.%I SET legacy_stripe_customer_id = COALESCE(legacy_stripe_customer_id, stripe_customer_id)',
          t
        );
        EXECUTE format('ALTER TABLE public.%I DROP COLUMN stripe_customer_id', t);
        RAISE NOTICE 'public.%: valores de stripe_customer_id mesclados em legacy_stripe_customer_id.', t;
      END IF;
    END IF;
  END LOOP;
END
$$;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS legacy_stripe_customer_id TEXT;
ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS legacy_stripe_customer_id TEXT;

COMMENT ON COLUMN public.clientes.legacy_stripe_customer_id IS
  'Legado (customer global da migração antiga). Preservado para auditoria; não usar em código novo.';
COMMENT ON COLUMN public.customer_subscriptions.legacy_stripe_customer_id IS
  'Legado (customer global da migração antiga). Preservado para auditoria; referência nova é stripe_customer_account_id.';

-- Snapshot de benefícios: JSON object {servico_uuid: quantidade}. Só inteiros
-- positivos no intervalo INT; recusa escalares, arrays, chaves inválidas,
-- números negativos/fracionários/overflow, NaN/Infinity e chaves duplicadas.
CREATE OR REPLACE FUNCTION public.is_valid_allowance_map(_value JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT COALESCE(jsonb_typeof(_value) = 'object', false)
     AND NOT EXISTS (
       SELECT 1
       FROM jsonb_each(_value) AS item(key, value)
       WHERE NOT (
         item.key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         AND jsonb_typeof(item.value) = 'number'
         AND item.value::NUMERIC::text NOT IN ('NaN', 'Infinity', '-Infinity')
         AND item.value::NUMERIC >= 1
         AND item.value::NUMERIC <= 2147483647
         AND item.value::NUMERIC = trunc(item.value::NUMERIC)
       )
     );
$$;
REVOKE ALL ON FUNCTION public.is_valid_allowance_map(JSONB) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.customer_subscriptions
  DROP CONSTRAINT IF EXISTS chk_contracted_allowances_valid;
ALTER TABLE public.customer_subscriptions
  ADD CONSTRAINT chk_contracted_allowances_valid
  CHECK (contracted_allowances IS NULL OR public.is_valid_allowance_map(contracted_allowances));

CREATE TABLE IF NOT EXISTS public.subscription_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.customer_subscriptions(id) ON DELETE CASCADE,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL CHECK (period_end > period_start),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  allowances JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, period_start),
  CHECK (public.is_valid_allowance_map(allowances))
);

COMMENT ON COLUMN public.subscription_periods.allowances IS
  'Snapshot imutável das quantidades contratadas: {servico_uuid: quantidade}.';

ALTER TABLE public.subscription_periods
  DROP CONSTRAINT IF EXISTS chk_subscription_periods_allowances_valid;
ALTER TABLE public.subscription_periods
  ADD CONSTRAINT chk_subscription_periods_allowances_valid
  CHECK (public.is_valid_allowance_map(allowances));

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
    REFERENCES public.customer_subscriptions(id) ON DELETE SET NULL,
  -- Origem comercial do atendimento:
  --   single       = serviço avulso (pago, gratuito ou promocional)
  --   subscription = serviço incluído/consumido de um plano
  ADD COLUMN IF NOT EXISTS billing_source TEXT NOT NULL DEFAULT 'single'
    CHECK (billing_source IN ('single', 'subscription')),
  -- Preço de tabela do serviço no momento do agendamento. Preserva o valor
  -- comercial mesmo quando o atendimento é coberto por assinatura.
  ADD COLUMN IF NOT EXISTS service_list_price_cents INT
    CHECK (service_list_price_cents IS NULL OR service_list_price_cents >= 0),
  -- Valor coberto pelo plano (informativo/relatório). NÃO é receita avulsa e
  -- NÃO entra na base de comissão.
  ADD COLUMN IF NOT EXISTS covered_amount_cents INT NOT NULL DEFAULT 0
    CHECK (covered_amount_cents >= 0);

COMMENT ON COLUMN public.agendamentos.customer_subscription_id IS
  'Assinatura que originou o agendamento, quando houver.';
COMMENT ON COLUMN public.agendamentos.billing_source IS
  'single = avulso; subscription = benefício de plano. Separa faturamento avulso da receita recorrente.';
COMMENT ON COLUMN public.agendamentos.service_list_price_cents IS
  'Preço de tabela do serviço no momento do agendamento (preserva o valor comercial original).';
COMMENT ON COLUMN public.agendamentos.covered_amount_cents IS
  'Valor do serviço coberto pelo plano. Informativo: não é receita avulsa nem base de comissão.';

-- ---------------------------------------------------------------------
-- Proteção financeira de INSERT público (defesa em profundidade).
-- O agendamento avulso continua permitido. Campos financeiros novos só são
-- escritos por caminho server-side autorizado (book_with_subscription), nunca
-- por anon/authenticated. A policy public create agendamentos restringe também.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_appointment_financial_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- Caminho confiável de benefício de plano (transaction-local, marcado por
  -- public.book_with_subscription, que é SECURITY DEFINER + service_role).
  IF current_setting('agendai.subscription_booking', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.billing_source IS DISTINCT FROM 'single' THEN
    RAISE EXCEPTION 'billing_source só pode ser single em inserção pública; subscription exige book_with_subscription.'
      USING ERRCODE='42501';
  END IF;
  IF coalesce(NEW.covered_amount_cents, 0) <> 0 THEN
    RAISE EXCEPTION 'covered_amount_cents não pode ser informado em inserção pública.'
      USING ERRCODE='42501';
  END IF;
  IF NEW.service_list_price_cents IS NOT NULL THEN
    RAISE EXCEPTION 'service_list_price_cents não pode ser informado em inserção pública.'
      USING ERRCODE='42501';
  END IF;
  IF NEW.customer_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION 'customer_subscription_id não pode ser informado em inserção pública.'
      USING ERRCODE='42501';
  END IF;
  IF coalesce(NEW.service_snapshot_price_cents, 0) < 0 THEN
    RAISE EXCEPTION 'service_snapshot_price_cents não pode ser negativo.'
      USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_appointment_financial_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_appointment_financial_fields ON public.agendamentos;
CREATE TRIGGER trg_enforce_appointment_financial_fields
  BEFORE INSERT ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_financial_fields();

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

-- Unicidade explícita (também cobre o caso de a migração antiga ter criado as
-- tabelas sem as constraints). Protege contra reprocessamento de webhooks.
CREATE UNIQUE INDEX IF NOT EXISTS uq_webhook_events_provider_event
  ON public.webhook_events(provider, event_id);

-- payment_transactions: normaliza IDs vazios/espaços para NULL. Não exclui
-- nenhuma linha e não altera o valor comercial do registro.
UPDATE public.payment_transactions
SET provider_payment_id = btrim(provider_payment_id)
WHERE provider_payment_id IS NOT NULL
  AND provider_payment_id <> btrim(provider_payment_id);

UPDATE public.payment_transactions
SET provider_payment_id = NULL
WHERE provider_payment_id IS NOT NULL
  AND btrim(provider_payment_id) = '';

-- Diagnóstico (manual) de duplicados antes de resolver:
--   SELECT provider, provider_payment_id, count(*)
--   FROM public.payment_transactions
--   WHERE provider_payment_id IS NOT NULL
--   GROUP BY 1, 2 HAVING count(*) > 1;
-- Com duplicados, o índice único NÃO é criado: registra WARNING e cria um
-- índice comum. Nada é apagado automaticamente. Resolva manualmente e rode a
-- migração novamente para obter o índice único.
DROP INDEX IF EXISTS public.uq_payment_transactions_provider_payment;
DO $$
DECLARE
  dupes INT;
BEGIN
  SELECT count(*) INTO dupes
  FROM (
    SELECT provider, provider_payment_id
    FROM public.payment_transactions
    WHERE provider_payment_id IS NOT NULL
    GROUP BY provider, provider_payment_id
    HAVING count(*) > 1
  ) d;

  IF dupes > 0 THEN
    RAISE WARNING
      '% duplicata(s) em payment_transactions(provider, provider_payment_id): índice único não criado. Corrija manualmente e reaplique.',
      dupes;
    CREATE INDEX IF NOT EXISTS uq_payment_transactions_provider_payment
      ON public.payment_transactions(provider, provider_payment_id)
      WHERE provider_payment_id IS NOT NULL;
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_provider_payment
      ON public.payment_transactions(provider, provider_payment_id)
      WHERE provider_payment_id IS NOT NULL;
  END IF;
END
$$;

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
CREATE INDEX IF NOT EXISTS idx_agendamentos_billing_source
  ON public.agendamentos(professional_id, billing_source, starts_at);
CREATE INDEX IF NOT EXISTS idx_planos_stripe_price
  ON public.planos(stripe_price_id) WHERE stripe_price_id IS NOT NULL;

-- =====================================================================
-- 7. RLS — leitura pelo dono, escrita somente via service_role no Worker
-- =====================================================================

-- Public avulso preservado; proteção financeira abaixo em 8.1.
-- A restrição existente continua; recriamos para adicionar proteção.

-- =====================================================================
-- 8.1 PROTEÇÃO FINANCEIRA DE INSERT PÚBLICO EM AGENDAMENTOS
-- =====================================================================
-- Public avulso preservado. A restrição existente continua; recriamos para
-- adicionar proteção dos novos campos financeiros. anon/authenticated só podem
-- criar serviço avulso (single, covered=0, list=NULL, sem customer_subscription_id).
-- billing_source='subscription' só via book_with_subscription service_role.
-- A policy recriada abaixo + trigger formam defesa em profundidade.
ALTER TABLE public.agendamentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public create agendamentos" ON public.agendamentos;
CREATE POLICY "public create agendamentos" ON public.agendamentos
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    starts_at > now()
    AND ends_at > starts_at
    AND ends_at - starts_at <= interval '24 hours'
    AND starts_at <= now() + interval '120 days'
    AND status = 'confirmed'
    AND btrim(client_name) <> ''
    AND char_length(btrim(client_name)) BETWEEN 2 AND 200
    AND regexp_replace(btrim(client_phone), '\D', '', 'g') ~ '^[0-9]{10,11}$'
    AND (client_email IS NULL OR client_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
    AND char_length(btrim(service_snapshot_name)) <= 200
    AND (agendamentos.notes IS NULL OR char_length(btrim(agendamentos.notes)) <= 500)
    AND service_snapshot_price_cents >= 0
    AND EXISTS (
      SELECT 1 FROM public.servicos s
      WHERE s.id = agendamentos.service_id
        AND s.professional_id = agendamentos.professional_id
        AND s.is_active
    )
    AND (
      agendamentos.employee_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.funcionarios e
        WHERE e.id = agendamentos.employee_id
          AND e.professional_id = agendamentos.professional_id
          AND e.is_active
      )
    )
    -- novos campos financeiros nunca aceitos em INSERT público
    AND agendamentos.billing_source = 'single'
    AND coalesce(agendamentos.covered_amount_cents, 0) = 0
    AND agendamentos.service_list_price_cents IS NULL
    AND agendamentos.customer_subscription_id IS NULL
  );

ALTER TABLE public.saas_plans ENABLE ROW LEVEL SECURITY;
-- Catálogo interno da plataforma: não é usado pelo agendamento público.
-- Mantém o hardening de 20261125130000_security_advisor_fixes_v2.sql.
DROP POLICY IF EXISTS "public read saas_plans" ON public.saas_plans;
DROP POLICY IF EXISTS "authenticated read saas_plans" ON public.saas_plans;
CREATE POLICY "authenticated read saas_plans" ON public.saas_plans
  FOR SELECT TO authenticated USING (is_active);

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
-- A página pública /p/:slug precisa saber quais serviços pertencem aos planos
-- ativos do estabelecimento. A leitura pública fica restrita a linhas de planos
-- ativos de estabelecimentos publicados (slug preenchido), sem abrir USING(true).
DROP POLICY IF EXISTS "public read plano_servicos" ON public.plano_servicos;
CREATE POLICY "public read plano_servicos" ON public.plano_servicos
  FOR SELECT TO public USING (
    EXISTS (
      SELECT 1
      FROM public.planos pl
      JOIN public.profissionais p ON p.id = pl.professional_id
      WHERE pl.id = plano_servicos.plan_id
        AND pl.is_active
        AND p.slug IS NOT NULL
        AND length(btrim(p.slug)) > 0
    )
  );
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

REVOKE ALL ON public.saas_plans FROM anon;
GRANT SELECT ON public.saas_plans TO authenticated;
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
-- webhook_events: somente service_role. Revoga explicitamente qualquer grant
-- herdado de execuções antigas e garante a sequência da identity para o Worker.
REVOKE ALL ON public.webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.webhook_events TO service_role;
DO $$
BEGIN
  IF to_regclass('public.webhook_events_id_seq') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.webhook_events_id_seq TO service_role';
  END IF;
END
$$;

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

-- access_code de cliente antigo NULL/inválido é tratado por remediation
-- separada; agendamento avulso NÃO exige access_code. Novos/atualizados
-- clientes recebem 6 dígitos únicos por profissional. Public avulso não
-- depende deste trigger para inserir agendamentos.
CREATE OR REPLACE FUNCTION public.enforce_client_access_code()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_attempt INT := 0;
BEGIN
  IF NEW.professional_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('agendai:client-access:' || NEW.professional_id::text)::BIGINT);
  END IF;

  v_code := nullif(btrim(coalesce(NEW.access_code, '')), '');
  IF v_code !~ '^[0-9]{6}$' THEN
    v_code := NULL;
  END IF;

  WHILE v_code IS NULL
        OR EXISTS (
          SELECT 1 FROM public.clientes c
          WHERE c.professional_id = NEW.professional_id
            AND c.access_code = v_code
            AND c.id IS DISTINCT FROM NEW.id
        ) LOOP
    v_attempt := v_attempt + 1;
    IF v_attempt > 100 THEN
      RAISE EXCEPTION 'Não foi possível gerar access_code único.' USING ERRCODE = '23505';
    END IF;
    v_code := public.generate_access_code();
  END LOOP;

  NEW.access_code := v_code;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_client_access_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_client_access_code ON public.clientes;
CREATE TRIGGER trg_client_access_code
  BEFORE INSERT OR UPDATE OF access_code, professional_id ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_client_access_code();

CREATE UNIQUE INDEX IF NOT EXISTS uq_clientes_professional_access_code
  ON public.clientes(professional_id, access_code)
  WHERE access_code IS NOT NULL;

-- ---------------------------------------------------------------------
-- 9.1 Sincronização Stripe de planos sem enfraquecer o RBAC
-- ---------------------------------------------------------------------
-- Falha segura: dependências essenciais são exigidas antes de recriar trigger.
-- NÃO há fallback RETURN NEW se current_user_role/security_core não existir.
DO $$
BEGIN
  IF to_regprocedure('public.current_user_role()') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.current_user_role()';
  END IF;
  IF to_regprocedure('public.require_editor_role()') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.require_editor_role()';
  END IF;
  IF to_regprocedure('public.require_admin_role()') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.require_admin_role()';
  END IF;
  IF to_regprocedure('public.update_updated_at_column()') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.update_updated_at_column()';
  END IF;
  IF to_regprocedure('public.check_contact_rate_limit(text,text,integer,interval)') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.check_contact_rate_limit(text,text,integer,interval)';
  END IF;
  IF to_regprocedure('pg_catalog.hashtext(text)') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: pg_catalog.hashtext(text)';
  END IF;
  IF to_regclass('public.public_contact_attempts') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.public_contact_attempts';
  END IF;
  IF to_regclass('public.user_security') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.user_security';
  END IF;
  IF to_regclass('public.agendamentos') IS NULL THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.agendamentos';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid=to_regclass('public.agendamentos')
      AND conname='no_conflito_agendamentos'
  ) THEN
    RAISE EXCEPTION 'dependência essencial ausente: public.agendamentos.no_conflito_agendamentos';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    RAISE EXCEPTION 'dependência essencial ausente: papel service_role';
  END IF;
END
$$;

-- A RPC set_plan_stripe_ids roda como service_role e precisa gravar somente
-- stripe_product_id/stripe_price_id/periodicity. O trigger abaixo preserva o
-- RBAC normal (admin/editor) e libera apenas a transação marcada pela RPC.
-- A marca é transaction-local e só a RPC service_role a define.
--
-- Dependências essenciais: se ausentes, a migration DEVE falhar de maneira
-- segura. NÃO usar fallback que transforme trigger de segurança em RETURN NEW.
DO $$
BEGIN
  IF to_regprocedure('public.current_user_role()') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.current_user_role(). Aplique security_core antes.';
  END IF;
  IF to_regprocedure('public.require_editor_role()') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.require_editor_role(). Aplique security_core antes.';
  END IF;
  IF to_regprocedure('public.require_admin_role()') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.require_admin_role(). Aplique security_core antes.';
  END IF;
  IF to_regprocedure('public.update_updated_at_column()') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.update_updated_at_column().';
  END IF;
  IF to_regprocedure('public.check_contact_rate_limit(text,text,integer,interval)') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.check_contact_rate_limit(text,text,integer,interval).';
  END IF;
  IF to_regprocedure('pg_catalog.hashtext(text)') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: pg_catalog.hashtext(text).';
  END IF;
  IF to_regclass('public.public_contact_attempts') IS NULL THEN
    RAISE EXCEPTION 'Dependência ausente: public.public_contact_attempts.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    WHERE con.conname = 'no_conflito_agendamentos'
      AND con.conrelid = to_regclass('public.agendamentos')
  ) THEN
    RAISE EXCEPTION 'Dependência ausente: public.agendamentos.no_conflito_agendamentos. Não permitir double booking.';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.require_plan_stripe_sync_or_editor()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF current_setting('agendai.plan_stripe_sync', true) = 'on' THEN
    IF TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION 'Permissão negada: sincronização Stripe só altera planos existentes.';
    END IF;
    -- Só os três campos de integração podem mudar nesse caminho confiável.
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.professional_id IS DISTINCT FROM OLD.professional_id
       OR NEW.name IS DISTINCT FROM OLD.name
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.requires_account IS DISTINCT FROM OLD.requires_account
       OR NEW.grace_usage_days IS DISTINCT FROM OLD.grace_usage_days
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Permissão negada: sincronização Stripe só pode alterar product/price/periodicity.';
    END IF;
    RETURN NEW;
  END IF;

  IF public.current_user_role() NOT IN ('admin', 'editor') THEN
    RAISE EXCEPTION 'Permissão negada: esta ação exige perfil de editor ou administrador.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_plan_stripe_sync_or_editor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_rbac_write_planos ON public.planos;
CREATE TRIGGER trg_rbac_write_planos
  BEFORE INSERT OR UPDATE ON public.planos
  FOR EACH ROW EXECUTE FUNCTION public.require_plan_stripe_sync_or_editor();

-- =====================================================================
-- 10. RPC de consulta do portal do cliente (phone/email + código de acesso)
-- =====================================================================

-- Normalização única de contato (telefone/e-mail) usada pelas RPCs públicas.
-- Telefone: somente dígitos; remove o DDI 55 quando presente (12-13 dígitos).
-- E-mail: minúsculo. É IMMUTABLE para poder ser usada em comparações SQL.
CREATE OR REPLACE FUNCTION public.normalize_booking_contact(_value TEXT)
RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE SET search_path = public
AS $$
DECLARE
  v TEXT := btrim(coalesce(_value, ''));
BEGIN
  IF position('@' IN v) > 0 THEN
    RETURN lower(v);
  END IF;
  v := regexp_replace(v, '\D', '', 'g');
  IF length(v) BETWEEN 12 AND 13 AND left(v, 2) = '55' THEN
    v := substr(v, 3);
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.normalize_booking_contact(TEXT) FROM PUBLIC, anon, authenticated;

-- A assinatura antiga de 2 argumentos é removida para não coexistir com a nova
-- (que aceita opcionalmente _professional_id). O portal continua funcionando
-- sem o parâmetro; quando informado, restringe ao estabelecimento.
DROP FUNCTION IF EXISTS public.lookup_client_subscriptions(TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.lookup_client_subscriptions(
  _contact TEXT,
  _code TEXT,
  _professional_id UUID DEFAULT NULL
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
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  -- Normaliza/valida ANTES do rate limit para não haver chaves alternativas
  -- (espaços, formatação, DDI) que contornem o limite.
  IF contact_norm = '' OR code_norm IS NULL
     OR length(code_norm) <> 6 OR code_norm !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN; END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN RETURN; END IF;
  END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'sub_lookup', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_lookup', 20, interval '15 minutes') THEN RETURN; END IF;

  RETURN QUERY
    WITH matched_clients AS (
      SELECT c.id, c.professional_id
      FROM public.clientes c
      WHERE (_professional_id IS NULL OR c.professional_id = _professional_id)
        AND c.access_code = code_norm
        AND (
          (is_email AND public.normalize_booking_contact(c.email) = contact_norm)
          OR (NOT is_email AND public.normalize_booking_contact(c.phone) = contact_norm)
        )
    )
    SELECT cs.id, cs.professional_id, p.business_name, p.slug,
           pl.name, pl.price_cents, pl.periodicity, cs.status,
           cs.current_period_start, cs.current_period_end, cs.cancel_at, c.name
    FROM matched_clients c
    -- O cliente e a assinatura precisam pertencer ao MESMO estabelecimento.
    JOIN public.customer_subscriptions cs
      ON cs.client_id = c.id
     AND cs.professional_id = c.professional_id
    JOIN public.profissionais p ON p.id = cs.professional_id
    JOIN public.planos pl
      ON pl.id = cs.plan_id
     AND pl.professional_id = cs.professional_id
    ORDER BY cs.created_at DESC
    LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID) TO anon, authenticated;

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
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  v_client_id UUID;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF _professional_id IS NULL OR contact_norm = '' OR code_norm IS NULL
     OR length(code_norm) <> 6 OR code_norm !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN; END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN RETURN; END IF;
  END IF;

  -- Rate limit depois da normalização (evita variantes do mesmo contato).
  IF NOT public.check_contact_rate_limit('__global__', 'sub_benefits', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_benefits', 20, interval '15 minutes') THEN RETURN; END IF;

  SELECT c.id INTO v_client_id
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND (
      (is_email AND public.normalize_booking_contact(c.email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(c.phone) = contact_norm)
    )
  LIMIT 1;
  IF v_client_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
    SELECT cs.id,
           pl.id,
           pl.name,
           s.id,
           s.name,
           q.quantity,
           least(coalesce(u.used, 0), q.quantity)::INT,
           greatest(q.quantity - least(coalesce(u.used, 0), q.quantity), 0)::INT,
           sp.period_end,
           cs.status
    FROM public.customer_subscriptions cs
    JOIN public.planos pl
      ON pl.id = cs.plan_id
     AND pl.professional_id = cs.professional_id
    -- Fonte única: o snapshot do período contratado. A configuração atual de
    -- plano_servicos não pode conceder nem retirar benefícios de um ciclo.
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
    JOIN LATERAL (
      SELECT item.key AS servico_id, (item.value::NUMERIC)::INT AS quantity
      FROM jsonb_each(sp.allowances) AS item(key, value)
      WHERE public.is_valid_allowance_map(sp.allowances)
        AND item.key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND jsonb_typeof(item.value) = 'number'
    ) q ON TRUE
    JOIN public.servicos s
      ON s.id = q.servico_id::UUID
     AND s.professional_id = cs.professional_id
     AND s.is_active
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(su.quantity), 0)::BIGINT AS used
      FROM public.subscription_usage su
      WHERE su.subscription_id = cs.id
        AND su.period_id = sp.id
        AND su.servico_id = q.servico_id::UUID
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
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  v_client public.clientes%ROWTYPE;
  v_sub public.customer_subscriptions%ROWTYPE;
  v_plan public.planos%ROWTYPE;
  v_period public.subscription_periods%ROWTYPE;
  v_service public.servicos%ROWTYPE;
  v_pro_tz TEXT;
  v_local_start TIMESTAMP;
  v_local_end TIMESTAMP;
  v_has_employees BOOLEAN := FALSE;
  v_allowance INT;
  v_used BIGINT;
  v_appointment_id UUID;
  v_access_code TEXT;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF _professional_id IS NULL OR _subscription_id IS NULL OR _service_id IS NULL
     OR contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6
     OR code_norm !~ '^[0-9]{6}$'
     OR coalesce(btrim(_client_name), '') = ''
     OR char_length(btrim(_client_name)) < 2 OR char_length(btrim(_client_name)) > 200
     OR _starts_at IS NULL OR _ends_at IS NULL OR _ends_at <= _starts_at
     OR _starts_at <= now() THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  IF _client_email IS NOT NULL AND btrim(_client_email) <> ''
     AND btrim(_client_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  IF _starts_at > now() + interval '120 days' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Serializa consumo da assinatura e inserção na agenda desta transação.
  PERFORM pg_advisory_xact_lock(hashtext('agendai:sub:' || _subscription_id::text)::BIGINT);
  PERFORM pg_advisory_xact_lock(hashtext('agendai:agenda:' || _professional_id::text)::BIGINT);

  -- Rate limit somente depois da normalização do contato.
  IF NOT public.check_contact_rate_limit('__global__', 'sub_book', 400, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_book', 20, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_client
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND (
      (is_email AND public.normalize_booking_contact(c.email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(c.phone) = contact_norm)
    )
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;
  -- O telefone do agendamento precisa ser o mesmo do cliente autenticado.
  IF public.normalize_booking_contact(_client_phone)
     <> public.normalize_booking_contact(v_client.phone) THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;

  SELECT cs.* INTO v_sub
  FROM public.customer_subscriptions cs
  WHERE cs.id = _subscription_id
    AND cs.professional_id = _professional_id
    AND cs.client_id = v_client.id;
  IF NOT FOUND THEN
    -- 404: assinatura não existe (ou não pertence a este cliente/tenant).
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT pl.* INTO v_plan
  FROM public.planos pl
  WHERE pl.id = v_sub.plan_id
    AND pl.professional_id = _professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;

  -- A duração é a do serviço; o cliente não escolhe um bloco menor/maior.
  IF _ends_at <> _starts_at + make_interval(mins => v_service.duration_minutes) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  -- Se existir funcionário ativo habilitado para o serviço, ele é obrigatório:
  -- NULL não pode ser usado para escapar da agenda/bloqueios do funcionário.
  SELECT EXISTS (
    SELECT 1
    FROM public.funcionarios f
    JOIN public.servicos_funcionario sf ON sf.employee_id = f.id
    WHERE f.professional_id = _professional_id
      AND f.is_active
      AND sf.service_id = _service_id
  ) INTO v_has_employees;

  IF _employee_id IS NULL THEN
    IF v_has_employees THEN
      RAISE EXCEPTION 'invalid_employee' USING ERRCODE = '22023';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM public.funcionarios f
    JOIN public.servicos_funcionario sf ON sf.employee_id = f.id
    WHERE f.id = _employee_id
      AND f.professional_id = _professional_id
      AND f.is_active
      AND sf.service_id = _service_id
  ) THEN
    RAISE EXCEPTION 'invalid_employee' USING ERRCODE = '22023';
  END IF;

  -- Disponibilidade server-side: horário do negócio, bloqueios do negócio e,
  -- quando houver funcionário, a agenda/bloqueios específicos dele.
  SELECT coalesce(nullif(btrim(p.timezone), ''), 'America/Sao_Paulo')
  INTO v_pro_tz
  FROM public.profissionais p
  WHERE p.id = _professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
  END IF;

  v_local_start := _starts_at AT TIME ZONE v_pro_tz;
  v_local_end := _ends_at AT TIME ZONE v_pro_tz;

  IF NOT EXISTS (
    SELECT 1 FROM public.horarios h
    WHERE h.professional_id = _professional_id
      AND h.weekday = EXTRACT(DOW FROM v_local_start)::INT
      AND h.start_time <= v_local_start::TIME
      AND h.end_time >= v_local_end::TIME
      AND v_local_start::DATE = v_local_end::DATE
  ) THEN
    RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bloqueios b
    WHERE b.professional_id = _professional_id
      AND _starts_at < b.ends_at
      AND _ends_at > b.starts_at
  ) THEN
    RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
  END IF;

  IF _employee_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.disponibilidade_funcionario d
      WHERE d.employee_id = _employee_id
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.disponibilidade_funcionario d
        WHERE d.employee_id = _employee_id
          AND d.weekday = EXTRACT(DOW FROM v_local_start)::INT
          AND d.start_time <= v_local_start::TIME
          AND d.end_time >= v_local_end::TIME
      ) THEN
        RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.bloqueios_funcionario bf
      WHERE bf.employee_id = _employee_id
        AND _starts_at < bf.ends_at
        AND _ends_at > bf.starts_at
    ) THEN
      RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Período: usa exclusivamente o snapshot contratado. Se o webhook ainda não
  -- gravou, materializa a partir de contracted_allowances (capturado no
  -- checkout). Sem snapshot, falha seguro: não concede benefício por engano.
  SELECT sp.* INTO v_period
  FROM public.subscription_periods sp
  WHERE sp.subscription_id = v_sub.id
    AND sp.status = 'open'
    AND now() >= sp.period_start
    AND now() < sp.period_end + make_interval(days => v_plan.grace_usage_days)
  ORDER BY sp.period_start DESC
  LIMIT 1;

  IF NOT FOUND THEN
    IF v_sub.contracted_allowances IS NOT NULL
       AND public.is_valid_allowance_map(v_sub.contracted_allowances)
       AND v_sub.current_period_start IS NOT NULL
       AND v_sub.current_period_end IS NOT NULL
       AND v_sub.current_period_end > v_sub.current_period_start THEN
      INSERT INTO public.subscription_periods (
        subscription_id, period_start, period_end, allowances, status
      )
      VALUES (
        v_sub.id,
        v_sub.current_period_start,
        v_sub.current_period_end,
        v_sub.contracted_allowances,
        'open'
      )
      ON CONFLICT (subscription_id, period_start) DO NOTHING;

      SELECT sp.* INTO v_period
      FROM public.subscription_periods sp
      WHERE sp.subscription_id = v_sub.id
        AND sp.period_start = v_sub.current_period_start
        AND sp.status = 'open'
      LIMIT 1;
    END IF;

    IF v_period.id IS NULL THEN
      RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NOT public.is_valid_allowance_map(v_period.allowances) THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_each_text(v_period.allowances) AS item(key, value)
    WHERE item.key = v_service.id::TEXT
  ) THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;

  v_allowance := (v_period.allowances ->> v_service.id::TEXT)::NUMERIC::INT;
  IF v_allowance <= 0 THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(sum(su.quantity), 0)::INT INTO v_used
  FROM public.subscription_usage su
  WHERE su.subscription_id = v_sub.id
    AND su.period_id = v_period.id
    AND su.servico_id = v_service.id;
  IF v_used >= v_allowance THEN
    RAISE EXCEPTION 'benefit_exhausted' USING ERRCODE = '22023';
  END IF;

  BEGIN
    -- Marca confiável para enforce_appointment_financial_fields (só esta
    -- função SECURITY DEFINER + service_role define agendai.subscription_booking).
    PERFORM set_config('agendai.subscription_booking', 'on', true);
    INSERT INTO public.agendamentos (
      professional_id, service_id, employee_id, starts_at, ends_at,
      client_name, client_phone, client_email, notes,
      service_snapshot_name, service_snapshot_price_cents, itens_snapshot,
      customer_subscription_id, billing_source, service_list_price_cents,
      covered_amount_cents, access_code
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
        'preco_lista_cents', v_service.price_cents,
        'coberto_cents', v_service.price_cents,
        'beneficio_assinatura', TRUE
      )),
      v_sub.id, 'subscription', v_service.price_cents, v_service.price_cents, NULL
    )
    RETURNING id, access_code INTO v_appointment_id, v_access_code;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'slot_conflict' USING ERRCODE = '22023';
  END;

  INSERT INTO public.subscription_usage (
    subscription_id, period_id, servico_id, appointment_id, quantity
  )
  VALUES (v_sub.id, v_period.id, v_service.id, v_appointment_id, 1);

  RETURN QUERY SELECT v_appointment_id, v_access_code;
END;
$$;

-- =====================================================================
-- 12. RPC de sincronização Stripe de planos (somente service_role)
-- =====================================================================
-- Valida tenant + IDs e atualiza exclusivamente as colunas de integração.
-- O trigger trg_rbac_write_planos libera apenas esta transação marcada e
-- continua exigindo admin/editor em qualquer escrita feita pelo app.
CREATE OR REPLACE FUNCTION public.set_plan_stripe_ids(
  _professional_id UUID,
  _plan_id UUID,
  _stripe_product_id TEXT,
  _stripe_price_id TEXT,
  _periodicity TEXT DEFAULT NULL
)
RETURNS TABLE(id UUID, stripe_product_id TEXT, stripe_price_id TEXT, periodicity TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_periodicity TEXT;
BEGIN
  IF _professional_id IS NULL OR _plan_id IS NULL
     OR _stripe_product_id IS NULL OR btrim(_stripe_product_id) = ''
     OR _stripe_price_id IS NULL OR btrim(_stripe_price_id) = '' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  IF btrim(_stripe_product_id) !~ '^prod_[A-Za-z0-9_]+$'
     OR btrim(_stripe_price_id) !~ '^price_[A-Za-z0-9_]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  SELECT pl.periodicity INTO v_periodicity
  FROM public.planos pl
  WHERE pl.id = _plan_id AND pl.professional_id = _professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'plan_not_found' USING ERRCODE = '22023';
  END IF;

  IF _periodicity IS NOT NULL THEN
    IF _periodicity NOT IN ('monthly', 'annually', 'custom') THEN
      RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
    END IF;
    v_periodicity := _periodicity;
  END IF;

  PERFORM set_config('agendai.plan_stripe_sync', 'on', true);

  UPDATE public.planos pl
  SET stripe_product_id = btrim(_stripe_product_id),
      stripe_price_id = btrim(_stripe_price_id),
      periodicity = v_periodicity
  WHERE pl.id = _plan_id AND pl.professional_id = _professional_id;

  RETURN QUERY
    SELECT pl.id, pl.stripe_product_id, pl.stripe_price_id, pl.periodicity
    FROM public.planos pl
    WHERE pl.id = _plan_id AND pl.professional_id = _professional_id;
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
REVOKE ALL ON FUNCTION public.set_plan_stripe_ids(UUID, UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_plan_stripe_ids(UUID, UUID, TEXT, TEXT, TEXT)
  TO service_role;

-- =====================================================================
-- 13. Contabilidade separada (views, security_invoker, sem apagar histórico)
-- =====================================================================
-- Separa faturamento avulso, valor coberto por plano, pagamento recebido e
-- receita recorrente. Nenhum registro histórico é alterado.
--
-- revenue_category por atendimento:
--   single_paid          = serviço avulso com preço comercial (não cancelado)
--   single_included_free = serviço avulso incluído/grátis (preço 0, não cancelado)
--   subscription_covered = atendimento incluído/consumido de plano
--   cancelled            = atendimento cancelado (não conta receita)
CREATE OR REPLACE VIEW public.booking_revenue_split
WITH (security_invoker = true) AS
SELECT
  a.professional_id,
  a.id AS appointment_id,
  a.starts_at,
  a.status,
  a.billing_source,
  a.customer_subscription_id,
  a.service_snapshot_name,
  a.service_snapshot_price_cents AS charged_amount_cents,
  coalesce(a.service_list_price_cents, a.service_snapshot_price_cents) AS commercial_price_cents,
  a.covered_amount_cents,
  CASE
    WHEN a.status = 'cancelled' THEN 'cancelled'
    WHEN a.billing_source = 'subscription' THEN 'subscription_covered'
    WHEN a.service_snapshot_price_cents = 0 THEN 'single_included_free'
    ELSE 'single_paid'
  END AS revenue_category
FROM public.agendamentos a;
REVOKE ALL ON public.booking_revenue_split FROM PUBLIC, anon;
GRANT SELECT ON public.booking_revenue_split TO authenticated, service_role;

-- Receita recebida vs. receita recorrente, a partir do ledger unificado.
--   revenue_class = 'recurring' (kind='subscription') vs. 'single'
-- pagamento recebido = status='confirmed'. Nada é comissão da Agendaí
-- (application_fee_amount é comissão fixa por fatura, separada da receita do
-- estabelecimento) e nunca duplica atendimentos cobertos por plano.
CREATE OR REPLACE VIEW public.payment_revenue_split
WITH (security_invoker = true) AS
SELECT
  pt.professional_id,
  pt.id AS payment_transaction_id,
  pt.provider,
  pt.kind,
  pt.status,
  pt.subscription_type,
  pt.amount_cents,
  pt.application_fee_amount,
  CASE WHEN pt.kind = 'subscription' THEN 'recurring' ELSE 'single' END AS revenue_class,
  pt.created_at
FROM public.payment_transactions pt;
REVOKE ALL ON public.payment_revenue_split FROM PUBLIC, anon;
GRANT SELECT ON public.payment_revenue_split TO authenticated, service_role;

COMMIT;
