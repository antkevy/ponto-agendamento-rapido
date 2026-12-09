-- =====================================================================
-- Agendaí — tabelas de assinatura de clientes finais (aditivo).
-- NÃO EXECUTADO. Nenhuma alteração de banco foi feita.
-- =====================================================================
--
-- Ordem: SEGUNDA. Depende de:
--   * public.is_valid_allowance_map(JSONB)  (20261201000000)
--   * public.profissionais, public.clientes, public.planos, public.servicos
--   * public.agendamentos
--   * public.update_updated_at_column()     (já existe no remoto)
--   * public.is_owner_of_professional(UUID) (já existe, SECURITY DEFINER)
--
-- Escopo: SOMENTE as quatro tabelas de assinatura do cliente final, seus
-- índices, RLS, políticas e grants. Nada de SaaS/Asaas, nada de Stripe
-- Connect, nada de agendamentos, nada de auth.
--
-- Regras: sem DROP, sem DELETE, sem TRUNCATE, sem CREATE OR REPLACE,
-- sem ALTER DEFAULT PRIVILEGES, sem GRANT ALL, sem ALTER ROLE,
-- sem remover coluna/constraint/política/função/trigger existente.
--
-- Histórico: FKs de histórico usam ON DELETE RESTRICT para que a exclusão
-- de profissional, cliente, assinatura, período ou agendamento NUNCA apague
-- registro de assinatura/consumo. plano_servicos é configuração (não é
-- histórico) e mantém CASCADE para planos/serviços.
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. TABELAS
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.customer_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.profissionais(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  plan_id UUID NOT NULL REFERENCES public.planos(id) ON DELETE RESTRICT,
  -- Account v2 (configuration.customer) escopada ao estabelecimento.
  stripe_customer_account_id TEXT,
  stripe_checkout_session_id TEXT,
  -- Nonce da tentativa de checkout atual (idempotência da Checkout Session).
  checkout_nonce TEXT,
  stripe_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'incomplete'
    CONSTRAINT chk_customer_subscriptions_status
    CHECK (status IN ('incomplete', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete_expired')),
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  usage_allowed BOOLEAN NOT NULL DEFAULT false,
  -- Snapshot imutável {servico_uuid: quantidade} capturado no checkout.
  -- Fonte única para criar subscription_periods.
  contracted_allowances JSONB
    CONSTRAINT chk_customer_subscriptions_contracted_allowances
    CHECK (contracted_allowances IS NULL OR public.is_valid_allowance_map(contracted_allowances)),
  -- Coluna legada preservada para auditoria; não usada em código novo.
  legacy_stripe_customer_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Não criar índice único adicional: esta constraint já cria o índice.
  -- Reinscrição após cancelamento no mesmo (professional_id, client_id,
  -- plan_id) segue PENDENTE de decisão arquitetural separada.
  CONSTRAINT uq_customer_subscriptions_tuple UNIQUE (professional_id, client_id, plan_id)
);

COMMENT ON TABLE public.customer_subscriptions IS
  'Assinatura do cliente final em um plano do estabelecimento — espelho do Stripe (direct charges).';

CREATE TABLE IF NOT EXISTS public.subscription_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- RESTRICT: apagar a assinatura não pode apagar o ciclo já contratado.
  subscription_id UUID NOT NULL
    REFERENCES public.customer_subscriptions(id) ON DELETE RESTRICT,
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL
    CONSTRAINT chk_subscription_periods_period_range
    CHECK (period_end > period_start),
  status TEXT NOT NULL DEFAULT 'open'
    CONSTRAINT chk_subscription_periods_status
    CHECK (status IN ('open', 'closed')),
  -- Snapshot imutável das quantidades contratadas no ciclo.
  allowances JSONB NOT NULL
    CONSTRAINT chk_subscription_periods_allowances
    CHECK (public.is_valid_allowance_map(allowances)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_subscription_periods_start UNIQUE (subscription_id, period_start)
);

COMMENT ON COLUMN public.subscription_periods.allowances IS
  'Snapshot imutável das quantidades contratadas: {servico_uuid: quantidade}.';

CREATE TABLE IF NOT EXISTS public.subscription_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- RESTRICT em toda a cadeia: é ledger de consumo, não pode sumir junto.
  subscription_id UUID NOT NULL
    REFERENCES public.customer_subscriptions(id) ON DELETE RESTRICT,
  period_id UUID NOT NULL
    REFERENCES public.subscription_periods(id) ON DELETE RESTRICT,
  servico_id UUID NOT NULL
    REFERENCES public.servicos(id) ON DELETE RESTRICT,
  appointment_id UUID NOT NULL
    REFERENCES public.agendamentos(id) ON DELETE RESTRICT,
  quantity INT NOT NULL DEFAULT 1
    CONSTRAINT chk_subscription_usage_quantity
    CHECK (quantity > 0),
  used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_subscription_usage_tuple
    UNIQUE (subscription_id, period_id, servico_id, appointment_id)
);

COMMENT ON TABLE public.subscription_usage IS
  'Ledger de consumo de serviços dentro de um ciclo de assinatura.';

CREATE TABLE IF NOT EXISTS public.plano_servicos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Configuração do plano: CASCADE é aceitável e não apaga histórico.
  plan_id UUID NOT NULL REFERENCES public.planos(id) ON DELETE CASCADE,
  servico_id UUID NOT NULL REFERENCES public.servicos(id) ON DELETE CASCADE,
  quantidade INT NOT NULL DEFAULT 1
    CONSTRAINT chk_plano_servicos_quantidade
    CHECK (quantidade > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_plano_servicos_plan_servico UNIQUE (plan_id, servico_id)
);

COMMENT ON TABLE public.plano_servicos IS
  'Serviços incluídos em cada ciclo de um plano do estabelecimento (configuração).';

-- =====================================================================
-- 1b. COMPATIBILIDADE COM O SCHEMA LEGADO
-- =====================================================================
-- 20260916000000_billing_and_payments já criou estas quatro tabelas (e o
-- bootstrap 20261126020000 as reaproveita). CREATE TABLE IF NOT EXISTS vira
-- no-op nesse caso e NUNCA adiciona colunas novas: por isso todo acréscimo é
-- feito também por ALTER TABLE ... ADD COLUMN IF NOT EXISTS. Verificado em
-- PostgreSQL 17 local aplicando a cadeia inteira do repositório.

ALTER TABLE public.customer_subscriptions
  ADD COLUMN IF NOT EXISTS stripe_customer_account_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id TEXT,
  ADD COLUMN IF NOT EXISTS checkout_nonce TEXT,
  ADD COLUMN IF NOT EXISTS contracted_allowances JSONB
    CONSTRAINT chk_customer_subscriptions_contracted_allowances
    CHECK (contracted_allowances IS NULL OR public.is_valid_allowance_map(contracted_allowances)),
  ADD COLUMN IF NOT EXISTS legacy_stripe_customer_id TEXT;

COMMENT ON COLUMN public.customer_subscriptions.stripe_customer_account_id IS
  'Account v2 (configuration.customer) escopada ao estabelecimento. Nunca usar customer global.';
COMMENT ON COLUMN public.customer_subscriptions.contracted_allowances IS
  'Snapshot {servico_uuid: quantidade} capturado no checkout. Base do período contratado.';
COMMENT ON COLUMN public.customer_subscriptions.legacy_stripe_customer_id IS
  'Legado (customer global da migração antiga). Preservado para auditoria; não usar em código novo.';

-- CHECK de validade do snapshot em tabela pré-existente (a legada não tinha).
-- NOT VALID: não falha por linhas antigas; vale para toda escrita nova.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.subscription_periods'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%is_valid_allowance_map%'
  ) THEN
    ALTER TABLE public.subscription_periods
      ADD CONSTRAINT chk_subscription_periods_allowances
      CHECK (public.is_valid_allowance_map(allowances)) NOT VALID;
  END IF;
END $$;

-- Constraints nomeadas novas: criar só quando não houver equivalente
-- (a legada usa outros nomes para os mesmos UNIQUE).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.customer_subscriptions'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey))
          = '{client_id,plan_id,professional_id}'::name[]
  ) THEN
    ALTER TABLE public.customer_subscriptions
      ADD CONSTRAINT uq_customer_subscriptions_tuple
      UNIQUE (professional_id, client_id, plan_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.subscription_periods'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey))
          = '{period_start,subscription_id}'::name[]
  ) THEN
    ALTER TABLE public.subscription_periods
      ADD CONSTRAINT uq_subscription_periods_start UNIQUE (subscription_id, period_start);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.subscription_usage'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey))
          = '{appointment_id,period_id,servico_id,subscription_id}'::name[]
  ) THEN
    ALTER TABLE public.subscription_usage
      ADD CONSTRAINT uq_subscription_usage_tuple
      UNIQUE (subscription_id, period_id, servico_id, appointment_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.plano_servicos'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey))
          = '{plan_id,servico_id}'::name[]
  ) THEN
    ALTER TABLE public.plano_servicos
      ADD CONSTRAINT uq_plano_servicos_plan_servico UNIQUE (plan_id, servico_id);
  END IF;
END $$;

-- =====================================================================
-- 2. ÍNDICES (sem duplicar o índice da constraint UNIQUE)
-- =====================================================================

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
CREATE INDEX IF NOT EXISTS idx_subscription_usage_period
  ON public.subscription_usage(period_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_servico
  ON public.subscription_usage(servico_id);
CREATE INDEX IF NOT EXISTS idx_subscription_usage_appointment
  ON public.subscription_usage(appointment_id);

CREATE INDEX IF NOT EXISTS idx_plano_servicos_plan
  ON public.plano_servicos(plan_id);
CREATE INDEX IF NOT EXISTS idx_plano_servicos_servico
  ON public.plano_servicos(servico_id);

-- =====================================================================
-- 3. RLS
-- =====================================================================

ALTER TABLE public.customer_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plano_servicos ENABLE ROW LEVEL SECURITY;

-- =====================================================================
-- 4. POLÍTICAS (somente SELECT; escrita é do service_role no Worker)
-- =====================================================================
-- Reutiliza public.is_owner_of_professional(UUID) — SECURITY DEFINER com
-- EXECUTE para authenticated — em vez de subquery direta em profissionais.

-- Em bancos com o schema legado estas políticas já existem com o mesmo nome
-- (20260916000000/20261125000000): duplicate_object é ignorado.
DO $$ BEGIN
CREATE POLICY "owner read customer_subscriptions" ON public.customer_subscriptions
  FOR SELECT TO authenticated
  USING (public.is_owner_of_professional(customer_subscriptions.professional_id));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
CREATE POLICY "owner read subscription_periods" ON public.subscription_periods
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.customer_subscriptions cs
      WHERE cs.id = subscription_periods.subscription_id
        AND public.is_owner_of_professional(cs.professional_id)
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
CREATE POLICY "owner read subscription_usage" ON public.subscription_usage
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.customer_subscriptions cs
      WHERE cs.id = subscription_usage.subscription_id
        AND public.is_owner_of_professional(cs.professional_id)
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Página pública /p/:slug: só linhas de planos ativos de estabelecimentos
-- publicados (slug preenchido), com serviço do MESMO profissional e ativo.
-- Sem USING(true). Sem FOR ALL.
DO $$ BEGIN
CREATE POLICY "public read plano_servicos" ON public.plano_servicos
  FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.planos pl
      JOIN public.profissionais p ON p.id = pl.professional_id
      JOIN public.servicos s
        ON s.id = plano_servicos.servico_id
       AND s.professional_id = pl.professional_id
      WHERE pl.id = plano_servicos.plan_id
        AND pl.is_active
        AND p.slug IS NOT NULL
        AND length(btrim(p.slug)) > 0
        AND s.is_active
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Isolamento entre estabelecimentos: o serviço vinculado tem que pertencer ao
-- mesmo profissional do plano, senão um dono poderia "reservar" serviço alheio.
DO $$ BEGIN
CREATE POLICY "owner insert plano_servicos" ON public.plano_servicos
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.planos pl
      JOIN public.servicos s
        ON s.id = plano_servicos.servico_id
       AND s.professional_id = pl.professional_id
      WHERE pl.id = plano_servicos.plan_id
        AND public.is_owner_of_professional(pl.professional_id)
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
CREATE POLICY "owner update plano_servicos" ON public.plano_servicos
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.planos pl
      JOIN public.servicos s
        ON s.id = plano_servicos.servico_id
       AND s.professional_id = pl.professional_id
      WHERE pl.id = plano_servicos.plan_id
        AND public.is_owner_of_professional(pl.professional_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.planos pl
      JOIN public.servicos s
        ON s.id = plano_servicos.servico_id
       AND s.professional_id = pl.professional_id
      WHERE pl.id = plano_servicos.plan_id
        AND public.is_owner_of_professional(pl.professional_id)
    )
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =====================================================================
-- 5. GRANTS MÍNIMOS (por tabela; nada global)
-- =====================================================================

-- customer_subscriptions:
--   authenticated: SELECT somente de colunas não sensíveis usadas pela UI/RLS.
--   service_role: SELECT/INSERT + UPDATE por coluna. contracted_allowances é
--   liberado apenas para a inicialização NULL -> valor; a imutabilidade real é
--   garantida pelo trigger trg_customer_subscriptions_snapshot_immutable.
--   Sem DELETE.
REVOKE ALL ON TABLE public.customer_subscriptions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (
  id, professional_id, client_id, plan_id, status,
  current_period_start, current_period_end,
  cancel_at, canceled_at, usage_allowed, created_at, updated_at
) ON TABLE public.customer_subscriptions TO authenticated;
GRANT SELECT, INSERT ON TABLE public.customer_subscriptions TO service_role;
GRANT UPDATE (
  status, current_period_start, current_period_end,
  cancel_at, canceled_at, usage_allowed,
  stripe_customer_account_id, stripe_checkout_session_id, checkout_nonce,
  stripe_subscription_id, contracted_allowances
) ON TABLE public.customer_subscriptions TO service_role;

-- subscription_periods:
--   authenticated: SELECT (RLS limita ao dono).
--   service_role: INSERT (webhook cria o ciclo) + UPDATE apenas de status.
--   allowances e as datas do período ficam imutáveis após o snapshot.
REVOKE ALL ON TABLE public.subscription_periods
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.subscription_periods TO authenticated;
GRANT SELECT, INSERT ON TABLE public.subscription_periods TO service_role;
GRANT UPDATE (status) ON TABLE public.subscription_periods TO service_role;

-- subscription_usage:
--   authenticated: SELECT (RLS limita ao dono).
--   service_role: SELECT, INSERT. Ledger append-only: sem UPDATE/DELETE.
REVOKE ALL ON TABLE public.subscription_usage
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.subscription_usage TO authenticated;
GRANT SELECT, INSERT ON TABLE public.subscription_usage TO service_role;

-- plano_servicos:
--   anon/authenticated: SELECT das três colunas usadas por /p/:slug.
--   authenticated: INSERT/UPDATE para o dono (RLS). Sem DELETE.
--   service_role: SELECT, INSERT, UPDATE (leitura server-side do plano).
REVOKE ALL ON TABLE public.plano_servicos
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (id, plan_id, servico_id, quantidade)
  ON TABLE public.plano_servicos TO anon, authenticated;
GRANT INSERT, UPDATE ON TABLE public.plano_servicos TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.plano_servicos TO service_role;

-- =====================================================================
-- 6. TRIGGER updated_at (nome próprio; não substitui trigger existente)
-- =====================================================================

-- A legada já tem trg_customer_subscriptions_atualizado (mesma função): não
-- duplicar o trigger de updated_at.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.customer_subscriptions'::regclass
      AND NOT t.tgisinternal AND p.proname = 'update_updated_at_column'
  ) THEN
    CREATE TRIGGER trg_customer_subscriptions_updated_at
      BEFORE UPDATE ON public.customer_subscriptions
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- =====================================================================
-- 7. SNAPSHOT CONTRATADO IMUTÁVEL
-- =====================================================================
-- O checkout cria a linha sem contracted_allowances e depois grava o snapshot
-- (filtro contracted_allowances IS NULL). O webhook só preenche quando o valor
-- local está ausente. Logo, o único UPDATE legítimo é NULL -> valor válido.
-- Este trigger NÃO substitui nenhum trigger existente.

CREATE FUNCTION public.enforce_customer_subscription_snapshot_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.contracted_allowances IS NOT NULL
     AND NEW.contracted_allowances IS DISTINCT FROM OLD.contracted_allowances THEN
    RAISE EXCEPTION 'contracted_allowances é imutável após a primeira gravação'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_customer_subscription_snapshot_immutable()
  FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.customer_subscriptions'::regclass
      AND tgname = 'trg_customer_subscriptions_snapshot_immutable'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_customer_subscriptions_snapshot_immutable
      BEFORE UPDATE ON public.customer_subscriptions
      FOR EACH ROW EXECUTE FUNCTION public.enforce_customer_subscription_snapshot_immutable();
  END IF;
END $$;

COMMIT;
