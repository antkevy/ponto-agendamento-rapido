-- =====================================================================
-- Agendaí — Bloqueios nas RPCs de horários ocupados (18/12/2026)
-- Idempotente.
--
-- Problema (TestSprite BLOQUEIOS-001, reproduzido em 3 execuções):
-- bloqueio de dia inteiro criado no painel era ignorado pela página
-- pública, que oferecia todos os horários do dia.
--
-- A página pública dependia só da leitura direta de public.bloqueios /
-- public.bloqueios_funcionario (RLS + grants). Se essa leitura voltar
-- vazia por qualquer motivo (policy/grant divergente no banco remoto,
-- cache), o cliente calcula slots sem bloqueio nenhum.
--
-- Correção em camadas:
--   1) get_busy_slots / get_employee_busy_slots passam a incluir os
--      bloqueios (estabelecimento e funcionário) como janelas ocupadas.
--      São SECURITY DEFINER, então não dependem de RLS/grants do anon,
--      e continuam devolvendo só janelas de tempo, sem PII nem motivo.
--   2) Policies de leitura pública e grants de SELECT em bloqueios /
--      bloqueios_funcionario são reafirmados de forma idempotente,
--      para o banco remoto convergir com o repositório.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.get_busy_slots(_professional_id uuid, _from timestamptz, _to timestamptz)
RETURNS TABLE(starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH w AS (
    SELECT greatest(_from, now() - interval '1 day') AS f,
           least(_to, greatest(_from, now() - interval '1 day') + interval '62 days') AS t
  ), busy AS (
    SELECT a.starts_at, a.ends_at
    FROM public.agendamentos a, w
    WHERE a.professional_id = _professional_id
      AND a.status = 'confirmed'
      AND a.starts_at < w.t AND a.ends_at > w.f
    UNION ALL
    SELECT b.starts_at, b.ends_at
    FROM public.bloqueios b, w
    WHERE b.professional_id = _professional_id
      AND b.starts_at < w.t AND b.ends_at > w.f
  ), r AS (
    SELECT range_agg(tstzrange(busy.starts_at, busy.ends_at)) AS m
    FROM busy
    WHERE EXISTS (
      SELECT 1 FROM public.profissionais p
      WHERE p.id = _professional_id
        AND (p.slug IS NOT NULL OR p.user_id = auth.uid())
    )
  )
  SELECT lower(x), upper(x) FROM r, unnest(r.m) x;
$$;

CREATE OR REPLACE FUNCTION public.get_employee_busy_slots(_employee_id uuid, _from timestamptz, _to timestamptz)
RETURNS TABLE(starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH w AS (
    SELECT greatest(_from, now() - interval '1 day') AS f,
           least(_to, greatest(_from, now() - interval '1 day') + interval '62 days') AS t
  ), busy AS (
    SELECT a.starts_at, a.ends_at
    FROM public.agendamentos a, w
    WHERE a.employee_id = _employee_id
      AND a.status = 'confirmed'
      AND a.starts_at < w.t AND a.ends_at > w.f
    UNION ALL
    SELECT bf.starts_at, bf.ends_at
    FROM public.bloqueios_funcionario bf, w
    WHERE bf.employee_id = _employee_id
      AND bf.starts_at < w.t AND bf.ends_at > w.f
    UNION ALL
    -- Bloqueio do estabelecimento vale para todos os funcionários.
    SELECT b.starts_at, b.ends_at
    FROM public.bloqueios b, w
    JOIN public.funcionarios e ON e.id = _employee_id
    WHERE b.professional_id = e.professional_id
      AND b.starts_at < w.t AND b.ends_at > w.f
  ), r AS (
    SELECT range_agg(tstzrange(busy.starts_at, busy.ends_at)) AS m
    FROM busy
    WHERE EXISTS (
      SELECT 1
      FROM public.funcionarios e
      JOIN public.profissionais p ON p.id = e.professional_id
      WHERE e.id = _employee_id
        AND e.is_active
        AND (p.slug IS NOT NULL OR p.user_id = auth.uid())
    )
  )
  SELECT lower(x), upper(x) FROM r, unnest(r.m) x;
$$;

GRANT EXECUTE ON FUNCTION public.get_busy_slots(uuid, timestamptz, timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_employee_busy_slots(uuid, timestamptz, timestamptz) TO anon, authenticated;

-- Leitura pública dos bloqueios (só janelas futuras; motivo não é
-- selecionado pela página pública).
ALTER TABLE public.bloqueios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public read bloqueios" ON public.bloqueios;
CREATE POLICY "public read bloqueios" ON public.bloqueios
  FOR SELECT USING (ends_at > now());
GRANT SELECT ON public.bloqueios TO anon, authenticated;

ALTER TABLE public.bloqueios_funcionario ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "public read bloqueios_funcionario" ON public.bloqueios_funcionario;
CREATE POLICY "public read bloqueios_funcionario" ON public.bloqueios_funcionario
  FOR SELECT USING (
    ends_at > now()
    AND EXISTS (
      SELECT 1 FROM public.funcionarios e
      WHERE e.id = employee_id AND e.is_active
    )
  );
GRANT SELECT ON public.bloqueios_funcionario TO anon, authenticated;
