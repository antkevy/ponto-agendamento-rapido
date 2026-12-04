-- =====================================================================
-- Agendaí — ciclo de vida de benefícios, políticas de cancelamento e
-- snapshot de tolerância (grace_usage_days).
-- Correção das seções §4, §5 e §9 da segunda revisão. Aditiva/corretiva.
-- =====================================================================
--
-- Modelo (ledger, não saldo mágico):
--   subscription_usage é o registro de utilização. Cada linha nasce
--   'reserved' (reserva atômica feita por book_with_subscription), vira
--   'consumed' (concluído / no-show / cancelamento tardio) ou 'released'
--   (cancelamento com antecedência / pelo estabelecimento). As transições são
--   UPDATE ... WHERE status='reserved': idempotentes por construção.
--
-- Concorrência: as transições acontecem na mesma transação do UPDATE do
-- agendamento, sob o lock da linha do agendamento; duas requisições
-- simultâneas não conseguem transicionar a mesma reserva (a segunda encontra
-- status <> 'reserved').
--
-- Ator do cancelamento:
--   * trigger BEFORE (invoker) classifica: authenticated/service_role direto
--     = estabelecimento; execução sob SECURITY DEFINER (RPC pública) = cliente.
--   * trigger AFTER (definer) aplica o resultado no ledger.
--
-- Regras configuráveis por estabelecimento (profissionais):
--   cancellation_window_hours (default 24), late_cancel_policy
--   ('consume' default | 'release'), payment_grace_days (default 3).

BEGIN;

-- =====================================================================
-- 0. STATUS NO_SHOW NO ENUM DE AGENDAMENTOS
-- =====================================================================
-- Aditivo: preserva os valores existentes. Não é usado na mesma transação
-- (limitação do PostgreSQL para ALTER TYPE ... ADD VALUE).

ALTER TYPE public.appointment_status ADD VALUE IF NOT EXISTS 'no_show';

-- =====================================================================
-- 1. COLUNAS DO LEDGER
-- =====================================================================

ALTER TABLE public.subscription_usage
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'reserved'
    CONSTRAINT chk_subscription_usage_status
    CHECK (status IN ('reserved', 'consumed', 'released')),
  ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS release_reason TEXT;

-- Linhas legadas já representavam consumo (o ledger antigo era append-only).
UPDATE public.subscription_usage
   SET status = 'consumed', consumed_at = coalesce(consumed_at, used_at)
 WHERE status = 'reserved' AND consumed_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.agendamentos a
     WHERE a.id = subscription_usage.appointment_id
       AND a.status = 'confirmed'
   );

CREATE INDEX IF NOT EXISTS idx_subscription_usage_appointment_status
  ON public.subscription_usage(appointment_id, status);

GRANT UPDATE (status, consumed_at, released_at, release_reason)
  ON TABLE public.subscription_usage TO service_role;

-- =====================================================================
-- 2. POLÍTICAS DE CANCELAMENTO POR ESTABELECIMENTO
-- =====================================================================

ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS cancellation_window_hours INT NOT NULL DEFAULT 24
    CONSTRAINT chk_profissionais_cancellation_window CHECK (cancellation_window_hours >= 0),
  ADD COLUMN IF NOT EXISTS late_cancel_policy TEXT NOT NULL DEFAULT 'consume'
    CONSTRAINT chk_profissionais_late_cancel CHECK (late_cancel_policy IN ('consume', 'release')),
  ADD COLUMN IF NOT EXISTS no_show_policy TEXT NOT NULL DEFAULT 'consume'
    CONSTRAINT chk_profissionais_no_show CHECK (no_show_policy IN ('consume', 'release')),
  ADD COLUMN IF NOT EXISTS payment_grace_days INT NOT NULL DEFAULT 3
    CONSTRAINT chk_profissionais_payment_grace CHECK (payment_grace_days >= 0);

-- =====================================================================
-- 3. SNAPSHOT DE GRACE_USAGE_DAYS
-- =====================================================================
-- O valor é congelado na contratação e copiado para cada período. Alterações
-- posteriores no plano/estabelecimento não mudam ciclos já criados.

ALTER TABLE public.customer_subscriptions
  -- Nullable de propósito: o checkout grava o snapshot quando o valor ainda é
  -- NULL (filtro is.null). Com DEFAULT, a coluna nunca seria NULL e o
  -- snapshot nunca seria aplicado. Uso sempre com coalesce.
  ADD COLUMN IF NOT EXISTS contracted_grace_usage_days INT
    CONSTRAINT chk_customer_subscriptions_grace CHECK (contracted_grace_usage_days >= 0),
  -- Tolerância para pagamento recusado (dias), congelada na contratação.
  ADD COLUMN IF NOT EXISTS contracted_payment_grace_days INT
    CONSTRAINT chk_customer_subscriptions_payment_grace CHECK (contracted_payment_grace_days >= 0);

ALTER TABLE public.subscription_periods
  ADD COLUMN IF NOT EXISTS grace_usage_days INT;

UPDATE public.subscription_periods sp
   SET grace_usage_days = coalesce(cs.contracted_grace_usage_days, 0)
  FROM public.customer_subscriptions cs
 WHERE cs.id = sp.subscription_id AND sp.grace_usage_days IS NULL;

GRANT UPDATE (contracted_grace_usage_days, contracted_payment_grace_days)
  ON TABLE public.customer_subscriptions TO service_role;

-- Preenche o período a partir do snapshot da assinatura quando não informado.
CREATE OR REPLACE FUNCTION public.fill_period_grace_snapshot()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.grace_usage_days IS NULL THEN
    SELECT coalesce(cs.contracted_grace_usage_days, 0) INTO NEW.grace_usage_days
    FROM public.customer_subscriptions cs WHERE cs.id = NEW.subscription_id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fill_period_grace_snapshot() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.subscription_periods'::regclass
                 AND tgname = 'trg_subscription_periods_grace_snapshot' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_subscription_periods_grace_snapshot
      BEFORE INSERT ON public.subscription_periods
      FOR EACH ROW EXECUTE FUNCTION public.fill_period_grace_snapshot();
  END IF;
END $$;

-- =====================================================================
-- 4. VALIDAÇÃO DE VALIDADE NO MOMENTO DA RESERVA
-- =====================================================================
-- Impede reservar em período já expirado (period_end + grace do SNAPSHOT).
-- Vale também para o caminho do book_with_subscription (INSERT no ledger).

CREATE OR REPLACE FUNCTION public.enforce_usage_period_validity()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_end TIMESTAMPTZ;
  v_grace INT;
BEGIN
  SELECT sp.period_end, coalesce(sp.grace_usage_days, 0)
    INTO v_end, v_grace
  FROM public.subscription_periods sp
  WHERE sp.id = NEW.period_id;

  IF v_end IS NOT NULL AND now() > v_end + make_interval(days => v_grace) THEN
    RAISE EXCEPTION 'subscription_period_expired' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_usage_period_validity() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.subscription_usage'::regclass
                 AND tgname = 'trg_subscription_usage_period_validity' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_subscription_usage_period_validity
      BEFORE INSERT ON public.subscription_usage
      FOR EACH ROW EXECUTE FUNCTION public.enforce_usage_period_validity();
  END IF;
END $$;

-- =====================================================================
-- 5. CICLO DE VIDA: AGENDAMENTO → LEDGER
-- =====================================================================

-- 5a. Classificação do ator (invoker: enxerga o papel real da requisição).
CREATE OR REPLACE FUNCTION public.classify_appointment_actor()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM set_config(
      'agendai.usage_actor',
      CASE
        WHEN current_user IN ('authenticated', 'service_role', 'supabase_admin') THEN 'establishment'
        WHEN current_user = 'anon' THEN 'establishment'
        ELSE 'client'  -- RPC pública SECURITY DEFINER (cliente) ou dono
      END,
      true
    );
  END IF;
  RETURN NEW;
END;
$$;

-- 5b. Aplicação no ledger (definer: pode escrever em subscription_usage).
CREATE OR REPLACE FUNCTION public.settle_subscription_usage()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor TEXT := coalesce(current_setting('agendai.usage_actor', true), 'establishment');
  v_window INT;
  v_late TEXT;
  v_reason TEXT;
  v_outcome TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  IF NEW.customer_subscription_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'completed' THEN
    v_outcome := 'consume';
    v_reason := 'completed';
  ELSIF NEW.status = 'no_show' THEN
    SELECT coalesce(p.no_show_policy, 'consume') INTO v_late
    FROM public.profissionais p WHERE p.id = NEW.professional_id;
    v_outcome := CASE WHEN coalesce(v_late, 'consume') = 'release' THEN 'release' ELSE 'consume' END;
    v_reason := 'no_show';
  ELSIF NEW.status = 'cancelled' THEN
    SELECT coalesce(p.cancellation_window_hours, 24), coalesce(p.late_cancel_policy, 'consume')
      INTO v_window, v_late
    FROM public.profissionais p WHERE p.id = NEW.professional_id;

    IF v_actor = 'establishment' THEN
      v_outcome := 'release';
      v_reason := 'establishment_cancel';
    ELSIF NEW.starts_at - now() >= make_interval(hours => coalesce(v_window, 24)) THEN
      v_outcome := 'release';
      v_reason := 'client_early_cancel';
    ELSIF coalesce(v_late, 'consume') = 'release' THEN
      v_outcome := 'release';
      v_reason := 'client_late_cancel_policy_release';
    ELSE
      v_outcome := 'consume';
      v_reason := 'client_late_cancel';
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  IF v_outcome = 'release' THEN
    UPDATE public.subscription_usage
       SET status = 'released', released_at = now(), release_reason = v_reason
     WHERE appointment_id = NEW.id AND status = 'reserved';
  ELSE
    UPDATE public.subscription_usage
       SET status = 'consumed', consumed_at = now(), release_reason = v_reason
     WHERE appointment_id = NEW.id AND status = 'reserved';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.classify_appointment_actor() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_subscription_usage() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.agendamentos'::regclass
                 AND tgname = 'trg_appointments_usage_actor' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_appointments_usage_actor
      BEFORE UPDATE OF status ON public.agendamentos
      FOR EACH ROW EXECUTE FUNCTION public.classify_appointment_actor();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.agendamentos'::regclass
                 AND tgname = 'trg_appointments_usage_settle' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_appointments_usage_settle
      AFTER UPDATE OF status ON public.agendamentos
      FOR EACH ROW EXECUTE FUNCTION public.settle_subscription_usage();
  END IF;
END $$;

-- =====================================================================
-- 6. REVALIDAR VALIDADE AO REAGENDAR
-- =====================================================================
-- Um agendamento coberto por assinatura não pode ser movido para fora da
-- janela do período (period_end + grace do snapshot).

CREATE OR REPLACE FUNCTION public.enforce_reschedule_period_validity()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_end TIMESTAMPTZ;
BEGIN
  IF NEW.customer_subscription_id IS NOT NULL
     AND NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    SELECT sp.period_end + make_interval(days => coalesce(sp.grace_usage_days, 0))
      INTO v_end
    FROM public.subscription_usage su
    JOIN public.subscription_periods sp ON sp.id = su.period_id
    WHERE su.appointment_id = NEW.id AND su.status IN ('reserved', 'consumed')
    ORDER BY sp.period_start DESC
    LIMIT 1;

    IF v_end IS NOT NULL AND NEW.starts_at > v_end THEN
      RAISE EXCEPTION 'subscription_period_expired' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_reschedule_period_validity() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.agendamentos'::regclass
                 AND tgname = 'trg_appointments_reschedule_validity' AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_appointments_reschedule_validity
      BEFORE UPDATE OF starts_at ON public.agendamentos
      FOR EACH ROW EXECUTE FUNCTION public.enforce_reschedule_period_validity();
  END IF;
END $$;

COMMIT;
