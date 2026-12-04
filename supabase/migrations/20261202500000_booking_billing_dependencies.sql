-- =====================================================================
-- Agendaí — dependências de billing/assinatura para agendamentos (aditivo).
-- NÃO EXECUTADO. Nenhuma alteração de banco foi feita.
-- =====================================================================
--
-- Ordem: TERCEIRA. Roda depois de 20261202000000_subscription_tables_additive
-- (precisa de public.customer_subscriptions para a FK) e antes de
-- 20261203000000_book_subscription_additive (que usa estes objetos).
--
-- Escopo: SOMENTE o que as funções de assinatura e o checkout Stripe exigem:
--   * planos.periodicity, stripe_product_id, stripe_price_id,
--     requires_account, grace_usage_days
--   * agendamentos.customer_subscription_id, billing_source,
--     service_list_price_cents, covered_amount_cents (+ índices)
--   * public.normalize_booking_contact(TEXT)
--   * public.enforce_appointment_financial_fields() + trigger (INSERT e UPDATE)
--
-- Referência: 20261126020000_stripe_billing_bootstrap.sql (definições
-- existentes no projeto). Nenhuma operação destrutiva foi copiada: aqui só há
-- ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, CREATE FUNCTION e
-- CREATE TRIGGER.
--
-- Regras: sem DROP, sem DELETE, sem TRUNCATE, sem CREATE OR REPLACE,
-- sem ALTER DEFAULT PRIVILEGES, sem GRANT ALL, sem alterar auth,
-- sem substituir política/função/trigger existente e sem mudar o fluxo
-- original de agendamento (os defaults mantêm o comportamento atual).
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. PLANOS — produto recorrente no Stripe (conta Connect do estabelecimento)
-- =====================================================================

ALTER TABLE public.planos
  ADD COLUMN IF NOT EXISTS periodicity TEXT NOT NULL DEFAULT 'monthly'
    CHECK (periodicity IN ('monthly', 'annually', 'custom')),
  ADD COLUMN IF NOT EXISTS stripe_product_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_price_id TEXT,
  ADD COLUMN IF NOT EXISTS requires_account BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS grace_usage_days INT NOT NULL DEFAULT 0
    CHECK (grace_usage_days >= 0);

CREATE INDEX IF NOT EXISTS idx_planos_stripe_price
  ON public.planos(stripe_price_id)
  WHERE stripe_price_id IS NOT NULL;

-- =====================================================================
-- 2. AGENDAMENTOS — origem comercial do atendimento
-- =====================================================================

ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS customer_subscription_id UUID
    REFERENCES public.customer_subscriptions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS billing_source TEXT NOT NULL DEFAULT 'single'
    CHECK (billing_source IN ('single', 'subscription')),
  ADD COLUMN IF NOT EXISTS service_list_price_cents INT
    CHECK (service_list_price_cents IS NULL OR service_list_price_cents >= 0),
  ADD COLUMN IF NOT EXISTS covered_amount_cents INT NOT NULL DEFAULT 0
    CHECK (covered_amount_cents >= 0);

CREATE INDEX IF NOT EXISTS idx_agendamentos_customer_subscription
  ON public.agendamentos(customer_subscription_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_billing_source
  ON public.agendamentos(professional_id, billing_source, starts_at);

-- =====================================================================
-- 3. NORMALIZAÇÃO DE CONTATO (telefone/e-mail)
-- =====================================================================
-- Telefone: somente dígitos; remove DDI 55 quando presente (12-13 dígitos).
-- E-mail: minúsculo. IMMUTABLE para uso em comparações SQL.

CREATE FUNCTION public.normalize_booking_contact(_value TEXT)
RETURNS TEXT
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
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

REVOKE ALL ON FUNCTION public.normalize_booking_contact(TEXT)
  FROM PUBLIC, anon, authenticated;

-- =====================================================================
-- 4. PROTEÇÃO FINANCEIRA DO INSERT E DO UPDATE EM AGENDAMENTOS
-- =====================================================================
-- O agendamento avulso continua permitido. Campos financeiros novos só são
-- escritos pelo caminho server-side autorizado (book_with_subscription, que é
-- SECURITY DEFINER + service_role e marca agendai.subscription_booking).
-- Defesa em profundidade: mesmo que uma policy seja afrouxada no futuro, o
-- trigger barra o INSERT público com billing_source='subscription' E barra
-- qualquer UPDATE que tente alterar os quatro campos financeiros sem o
-- marcador transacional confiável (authenticated tem UPDATE em agendamentos
-- pela policy "owner update agendamentos").
--
-- Exceção deliberada: customer_subscription_id pode ir para NULL fora do
-- caminho confiável — é o que acontece quando o registro de assinatura é
-- removido (FK ON DELETE SET NULL). billing_source e covered_amount_cents
-- permanecem intactos, então a origem financeira do atendimento não se perde.
-- Reverter NULL → valor fora do caminho confiável continua proibido.

CREATE FUNCTION public.enforce_appointment_financial_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Caminho confiável de benefício de plano (transaction-local).
  IF current_setting('agendai.subscription_booking', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.billing_source IS DISTINCT FROM OLD.billing_source THEN
      RAISE EXCEPTION 'billing_source é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    IF coalesce(NEW.covered_amount_cents, 0) <> coalesce(OLD.covered_amount_cents, 0) THEN
      RAISE EXCEPTION 'covered_amount_cents é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.service_list_price_cents IS DISTINCT FROM OLD.service_list_price_cents THEN
      RAISE EXCEPTION 'service_list_price_cents é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    -- Só o desmembramento (valor → NULL, FK ON DELETE SET NULL) é aceito.
    IF NEW.customer_subscription_id IS DISTINCT FROM OLD.customer_subscription_id
       AND NOT (OLD.customer_subscription_id IS NOT NULL
                AND NEW.customer_subscription_id IS NULL) THEN
      RAISE EXCEPTION 'customer_subscription_id só pode ser alterado por book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.billing_source IS DISTINCT FROM 'single' THEN
    RAISE EXCEPTION 'billing_source só pode ser single em inserção pública; subscription exige book_with_subscription.'
      USING ERRCODE = '42501';
  END IF;
  IF coalesce(NEW.covered_amount_cents, 0) <> 0 THEN
    RAISE EXCEPTION 'covered_amount_cents não pode ser informado em inserção pública.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.service_list_price_cents IS NOT NULL THEN
    RAISE EXCEPTION 'service_list_price_cents não pode ser informado em inserção pública.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.customer_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION 'customer_subscription_id não pode ser informado em inserção pública.'
      USING ERRCODE = '42501';
  END IF;
  IF coalesce(NEW.service_snapshot_price_cents, 0) < 0 THEN
    RAISE EXCEPTION 'service_snapshot_price_cents não pode ser negativo.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_appointment_financial_fields()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_enforce_appointment_financial_fields
  BEFORE INSERT OR UPDATE ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_financial_fields();

COMMIT;
