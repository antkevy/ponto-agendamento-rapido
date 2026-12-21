-- =====================================================================
-- Agendaí — Sobreposição com agendamento sem responsável (21/12/2026)
-- Idempotente.
--
-- Problema: a exclusion constraint no_conflito_agendamentos usa a chave
-- COALESCE(employee_id, professional_id). Ela bloqueia
--   funcionário x mesmo funcionário  e  sem-responsável x sem-responsável,
-- mas NÃO bloqueia funcionário x sem-responsável do mesmo
-- estabelecimento (as chaves são UUIDs diferentes). Exemplo: serviço de
-- 40 min às 09:00 sem responsável (employee_id NULL, criado no painel
-- como "Sem responsável definido") e outro às 09:15 com o João eram
-- aceitos os dois, sobrepostos.
--
-- A página pública reforçava o furo: get_employee_busy_slots só devolvia
-- agendamentos daquele funcionário, então o horário das 09:15 aparecia
-- livre para o João mesmo com o agendamento sem responsável ocupando
-- 09:00-09:40. (get_busy_slots, usado quando não há funcionário, já
-- devolve o estabelecimento inteiro.)
--
-- Regra adotada (a mesma que get_busy_slots já sugeria): agendamento
-- sem responsável ocupa o estabelecimento inteiro. Ou seja, conflito
-- existe quando os intervalos [starts_at, ends_at) se cruzam, ambos
-- estão 'confirmed', são do mesmo professional_id e
--   novo.employee_id IS NULL
--   OR existente.employee_id IS NULL
--   OR existente.employee_id = novo.employee_id.
-- Funcionários diferentes continuam podendo atender em paralelo.
--
-- Correção em duas camadas:
--   1) get_employee_busy_slots passa a incluir os agendamentos
--      sem responsável do estabelecimento como janela ocupada.
--   2) Trigger BEFORE INSERT/UPDATE em agendamentos rejeita a
--      sobreposição no servidor (vale para página pública, painel,
--      sinal/deposit, assinatura e reagendamento), com advisory lock
--      por estabelecimento para fechar a corrida entre duas criações
--      simultâneas. O erro usa ERRCODE 23P01 e a mensagem contém
--      'no_conflito_agendamentos', então os tratamentos existentes no
--      cliente/servidor ("Esse horário acabou de ser reservado",
--      slot_conflict na assinatura, reembolso do sinal) continuam
--      funcionando sem alteração.
-- A exclusion constraint existente permanece como rede de segurança.
--
-- Observação: a migração NÃO falha se já existirem pares sobrepostos
-- antigos (o trigger só atua em escrita nova) e não cancela nada.
-- Para auditar o que já existe, ver a consulta em REVISAO.md.
-- =====================================================================

-- 1) Busy do funcionário inclui agendamentos sem responsável.
--    (Base: 20261218010000_busy_slots_include_blocks.sql; só muda o
--    ramo novo de UNION ALL.)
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
    -- Agendamento sem responsável ocupa o estabelecimento inteiro:
    -- sem este ramo, a página pública oferecia horários sobrepostos
    -- a ele para qualquer funcionário.
    SELECT a.starts_at, a.ends_at
    FROM public.agendamentos a, w
    JOIN public.funcionarios e ON e.id = _employee_id
    WHERE a.professional_id = e.professional_id
      AND a.employee_id IS NULL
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

GRANT EXECUTE ON FUNCTION public.get_employee_busy_slots(uuid, timestamptz, timestamptz) TO anon, authenticated;

-- 2) Barreira no servidor contra sobreposição funcionário x
--    sem-responsável (e qualquer outro cruzamento da regra acima).
CREATE OR REPLACE FUNCTION public.agendamentos_sem_sobreposicao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Só agendamento confirmado ocupa horário (mesmo critério da
  -- exclusion constraint e das RPCs de busy).
  IF NEW.status <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  -- Serializa criações/edições do mesmo estabelecimento até o fim da
  -- transação: sem isto, duas transações simultâneas enxergariam o
  -- horário livre ao mesmo tempo (READ COMMITTED) e ambas gravariam.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.professional_id::text, 0));

  IF EXISTS (
    SELECT 1
    FROM public.agendamentos a
    WHERE a.id <> NEW.id
      AND a.professional_id = NEW.professional_id
      AND a.status = 'confirmed'
      AND a.starts_at < NEW.ends_at
      AND a.ends_at > NEW.starts_at
      AND (
        NEW.employee_id IS NULL
        OR a.employee_id IS NULL
        OR a.employee_id = NEW.employee_id
      )
  ) THEN
    RAISE EXCEPTION 'no_conflito_agendamentos: horario sobreposto a outro agendamento confirmado'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.agendamentos_sem_sobreposicao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_agendamentos_sem_sobreposicao ON public.agendamentos;
CREATE TRIGGER trg_agendamentos_sem_sobreposicao
  BEFORE INSERT OR UPDATE OF professional_id, employee_id, starts_at, ends_at, status
  ON public.agendamentos
  FOR EACH ROW
  EXECUTE FUNCTION public.agendamentos_sem_sobreposicao();
