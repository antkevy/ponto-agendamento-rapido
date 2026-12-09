-- =====================================================================
-- Agendaí — RPCs do cliente (cancelar/reagendar) com contexto de
-- estabelecimento obrigatório. Correção §3/§5 da segunda revisão.
-- =====================================================================
--
-- As versões de 20260915000000 confiavam apenas em id do agendamento +
-- contato + código. Sem validar o estabelecimento, um id/código vazado (ou
-- colisão de 6 dígitos com o mesmo telefone) permitia agir em agendamento de
-- outro tenant. Aqui:
--   * _professional_id obrigatório: o agendamento precisa pertencer a ele;
--   * contato normalizado por public.normalize_booking_contact (igual ao banco);
--   * cancelamento tardio deixou de ser bloqueado: o agendamento é cancelado
--     e o crédito segue a política (consumido fora da janela) pelo trigger
--     de ciclo de vida; a UI informa o resultado;
--   * sem contexto, retorna FALSE (nunca varre tenants);
--   * rate limit mantido, depois da normalização.
--
-- As assinaturas antigas são removidas (sem dados) para não sobrar versão
-- sem tenant nem ambiguidade de sobrecarga no PostgREST.

BEGIN;

DROP FUNCTION IF EXISTS public.client_cancel_appointment(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.client_reschedule_appointment(UUID, TEXT, TIMESTAMPTZ, TEXT);

-- =====================================================================
-- 1. CANCELAR
-- =====================================================================

CREATE FUNCTION public.client_cancel_appointment(
  _id UUID,
  _contact TEXT,
  _code TEXT,
  _professional_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  target_id UUID;
  target_starts TIMESTAMPTZ;
BEGIN
  IF _professional_id IS NULL THEN
    RETURN FALSE;
  END IF;

  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6 THEN
    RETURN FALSE;
  END IF;
  IF code_norm !~ '^[0-9]{6}$' THEN
    RETURN FALSE;
  END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'cancel', 200, interval '15 minutes') THEN
    RAISE EXCEPTION 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'cancel', 5, interval '15 minutes') THEN
    RAISE EXCEPTION 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RETURN FALSE;
    END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN
      RETURN FALSE;
    END IF;
  END IF;

  SELECT a.id, a.starts_at INTO target_id, target_starts
  FROM public.agendamentos a
  WHERE a.id = _id
    AND a.professional_id = _professional_id
    AND a.status = 'confirmed'
    AND (
      (is_email AND public.normalize_booking_contact(a.client_email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(a.client_phone) = contact_norm)
    )
    AND a.access_code = code_norm;

  IF target_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Depois do horário marcado não é cancelamento (é no-show, tratado pelo
  -- estabelecimento).
  IF target_starts <= now() THEN
    RETURN FALSE;
  END IF;

  -- Cancelamento tardio é permitido: o trigger de ciclo de vida decide se o
  -- crédito é consumido (fora da janela) ou liberado (dentro dela).
  UPDATE public.agendamentos
  SET status = 'cancelled', updated_at = now()
  WHERE id = target_id;

  RETURN TRUE;
END;
$$;

-- =====================================================================
-- 2. REAGENDAR
-- =====================================================================

CREATE FUNCTION public.client_reschedule_appointment(
  _id UUID,
  _contact TEXT,
  _starts_at TIMESTAMPTZ,
  _code TEXT,
  _professional_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  row public.agendamentos%ROWTYPE;
  pro_tz TEXT;
  new_ends TIMESTAMPTZ;
  local_starts TIMESTAMP;
  local_ends TIMESTAMP;
BEGIN
  IF _professional_id IS NULL THEN
    RETURN FALSE;
  END IF;

  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6 THEN
    RETURN FALSE;
  END IF;
  IF code_norm !~ '^[0-9]{6}$' THEN
    RETURN FALSE;
  END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'reschedule', 200, interval '15 minutes') THEN
    RAISE EXCEPTION 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'reschedule', 10, interval '15 minutes') THEN
    RAISE EXCEPTION 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RETURN FALSE;
    END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN
      RETURN FALSE;
    END IF;
  END IF;

  SELECT a.* INTO row
  FROM public.agendamentos a
  WHERE a.id = _id
    AND a.professional_id = _professional_id
    AND a.status = 'confirmed'
    AND (
      (is_email AND public.normalize_booking_contact(a.client_email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(a.client_phone) = contact_norm)
    )
    AND a.access_code = code_norm;

  IF row.id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT p.timezone INTO pro_tz
  FROM public.profissionais p
  WHERE p.id = row.professional_id;

  IF _starts_at <= now() + interval '24 hours' THEN
    RAISE EXCEPTION 'Só é possível reagendar até 24 horas antes do horário marcado.';
  END IF;

  IF _starts_at > now() + interval '120 days' THEN
    RAISE EXCEPTION 'Não é possível reagendar com tanta antecedência.';
  END IF;

  new_ends := _starts_at + (row.ends_at - row.starts_at);

  pro_tz := COALESCE(NULLIF(btrim(pro_tz), ''), 'America/Sao_Paulo');
  local_starts := _starts_at AT TIME ZONE pro_tz;
  local_ends := new_ends AT TIME ZONE pro_tz;

  IF NOT EXISTS (
    SELECT 1 FROM public.horarios h
    WHERE h.professional_id = row.professional_id
      AND h.weekday = EXTRACT(DOW FROM local_starts)::int
      AND h.start_time <= local_starts::time
      AND h.end_time >= local_ends::time
  ) THEN
    RAISE EXCEPTION 'Fora do horário de funcionamento. Escolha outro horário.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bloqueios b
    WHERE b.professional_id = row.professional_id
      AND _starts_at < b.ends_at AND new_ends > b.starts_at
  ) THEN
    RAISE EXCEPTION 'Horário indisponível (bloqueio de agenda). Escolha outro.';
  END IF;

  IF row.employee_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.disponibilidade_funcionario d WHERE d.employee_id = row.employee_id
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.disponibilidade_funcionario d
      WHERE d.employee_id = row.employee_id
        AND d.weekday = EXTRACT(DOW FROM local_starts)::int
        AND d.start_time <= local_starts::time
        AND d.end_time >= local_ends::time
    ) THEN
      RAISE EXCEPTION 'Fora do horário deste profissional. Escolha outro horário.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.bloqueios_funcionario bf
      WHERE bf.employee_id = row.employee_id
        AND _starts_at < bf.ends_at AND new_ends > bf.starts_at
    ) THEN
      RAISE EXCEPTION 'Este profissional está bloqueado nesse período. Escolha outro horário.';
    END IF;
  END IF;

  BEGIN
    UPDATE public.agendamentos
    SET starts_at = _starts_at, ends_at = new_ends, updated_at = now()
    WHERE id = row.id;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'Esse horário acabou de ser reservado. Escolha outro.';
  END;

  RETURN TRUE;
END;
$$;

-- =====================================================================
-- 3. PERMISSÕES
-- =====================================================================

REVOKE ALL ON FUNCTION public.client_cancel_appointment(UUID, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_cancel_appointment(UUID, TEXT, TEXT, UUID)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.client_reschedule_appointment(UUID, TEXT, TIMESTAMPTZ, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_reschedule_appointment(UUID, TEXT, TIMESTAMPTZ, TEXT, UUID)
  TO anon, authenticated;

COMMIT;
