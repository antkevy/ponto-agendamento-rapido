-- =====================================================================
-- Agendaí — lookup_client_appointments com estabelecimento obrigatório.
-- Correção da auditoria §3 (segunda revisão). Migração ADITIVA/corretiva:
-- não altera nenhuma migração publicada.
-- =====================================================================
--
-- Problema (função de 20260915000000): a consulta recebia só contato+código e
-- derivava o estabelecimento do PRIMEIRO agendamento que casasse (LIMIT 1 sem
-- ordem). Com o mesmo contato/código em dois estabelecimentos, o resultado
-- podia ser o do outro tenant, e não havia contexto vindo da página (?pro=).
--
-- Correção:
--   * _professional_id é OBRIGATÓRIO na prática: NULL devolve vazio. O slug é
--     resolvido no frontend (página ?pro=) e enviado como id; o backend valida
--     que o estabelecimento existe.
--   * contato normalizado por public.normalize_booking_contact (telefone/e-mail)
--   * código de 6 dígitos validado
--   * credencial verificada DENTRO do estabelecimento: contato+código precisam
--     pertencer a um agendamento DESTE profissional
--   * todas as junções com professional_id igual
--   * rate limit global e por contato, depois da normalização
--   * retorno limitado a colunas da interface
--   * SECURITY DEFINER com search_path fixo; EXECUTE só anon/authenticated
--   * a assinatura legada de 2 argumentos é removida (sem dados) para não
--     deixar duas sobrecargas (PGRST203 no PostgREST / 42725 em SQL direto)

BEGIN;

-- =====================================================================
-- 1. REMOVER A ASSINATURA LEGADA
-- =====================================================================
-- Se 20260915000000 nunca rodou, é no-op. Chamadas antigas de 2 chaves
-- resolvem na função de 3 argumentos (DEFAULT NULL) → lista vazia.

DROP FUNCTION IF EXISTS public.lookup_client_appointments(TEXT, TEXT);

-- =====================================================================
-- 2. FUNÇÃO ÚNICA COM CONTEXTO DE ESTABELECIMENTO
-- =====================================================================

CREATE FUNCTION public.lookup_client_appointments(
  _contact TEXT,
  _code TEXT,
  _professional_id UUID DEFAULT NULL
)
RETURNS TABLE(
  id UUID,
  professional_id UUID,
  employee_id UUID,
  professional_business_name TEXT,
  professional_slug TEXT,
  professional_timezone TEXT,
  service_name TEXT,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  duration_minutes INT,
  status public.appointment_status,
  client_name TEXT
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  -- Sem estabelecimento não há consulta: nada é varrido por contato+código.
  IF _professional_id IS NULL THEN
    RETURN;
  END IF;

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

  -- Estabelecimento precisa existir (contexto validado no backend).
  IF NOT EXISTS (SELECT 1 FROM public.profissionais p WHERE p.id = _professional_id) THEN
    RETURN;
  END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'lookup_appts', 400, interval '15 minutes') THEN
    RETURN;
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'lookup_appts', 20, interval '15 minutes') THEN
    RETURN;
  END IF;

  -- A credencial (contato + código) precisa pertencer a um agendamento
  -- deste estabelecimento. Sem isso, código de outro tenant não revela nada.
  IF NOT EXISTS (
    SELECT 1
    FROM public.agendamentos a
    WHERE a.professional_id = _professional_id
      AND a.access_code = code_norm
      AND (
        (is_email AND public.normalize_booking_contact(a.client_email) = contact_norm)
        OR (NOT is_email AND public.normalize_booking_contact(a.client_phone) = contact_norm)
      )
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT a.id, a.professional_id, a.employee_id, p.business_name, p.slug, p.timezone,
           a.service_snapshot_name, a.starts_at, a.ends_at,
           (EXTRACT(EPOCH FROM (a.ends_at - a.starts_at)) / 60)::int,
           a.status, a.client_name
    FROM public.agendamentos a
    JOIN public.profissionais p ON p.id = a.professional_id
    WHERE a.professional_id = _professional_id
      AND (
        (is_email AND public.normalize_booking_contact(a.client_email) = contact_norm)
        OR (NOT is_email AND public.normalize_booking_contact(a.client_phone) = contact_norm)
      )
    ORDER BY a.starts_at DESC
    LIMIT 100;
END;
$$;

-- =====================================================================
-- 3. PERMISSÕES
-- =====================================================================

REVOKE ALL ON FUNCTION public.lookup_client_appointments(TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_client_appointments(TEXT, TEXT, UUID)
  TO anon, authenticated;

COMMIT;
