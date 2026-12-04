-- =====================================================================
-- Agendaí — registro do aceite da política de cancelamento no agendamento.
-- Seção §13 da segunda revisão. Aditiva.
-- =====================================================================
--
-- Mostrar a política antes de confirmar não basta: é preciso registrar QUAL
-- política valia no momento do aceite. O trigger grava, no próprio
-- agendamento, a data do aceite e uma versão textual derivada das regras do
-- estabelecimento naquele instante (v1:cancel=<horas>;late=<...>;noshow=<...>).
-- Depois de criado, o agendamento preserva esse registro mesmo que o
-- estabelecimento mude as regras.

BEGIN;

ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS policy_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS policy_version TEXT;

CREATE OR REPLACE FUNCTION public.record_booking_policy_acceptance()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_window INT;
  v_late TEXT;
  v_no_show TEXT;
BEGIN
  SELECT coalesce(p.cancellation_window_hours, 24),
         coalesce(p.late_cancel_policy, 'consume'),
         coalesce(p.no_show_policy, 'consume')
    INTO v_window, v_late, v_no_show
  FROM public.profissionais p
  WHERE p.id = NEW.professional_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  NEW.policy_accepted_at := coalesce(NEW.policy_accepted_at, now());
  NEW.policy_version := coalesce(
    NEW.policy_version,
    format('v1:cancel=%sh;late=%s;noshow=%s', v_window, v_late, v_no_show)
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_booking_policy_acceptance()
  FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.agendamentos'::regclass
      AND tgname = 'trg_agendamentos_policy_acceptance'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_agendamentos_policy_acceptance
      BEFORE INSERT ON public.agendamentos
      FOR EACH ROW EXECUTE FUNCTION public.record_booking_policy_acceptance();
  END IF;
END $$;

COMMIT;
