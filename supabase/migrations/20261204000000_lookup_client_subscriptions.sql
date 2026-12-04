-- =====================================================================
-- Agendaí — RPC pública de assinaturas do cliente final (aditivo).
-- NÃO EXECUTADO. Nenhuma alteração de banco foi feita.
-- =====================================================================
--
-- Ordem: QUINTA (depois de 20261202500000, que cria
-- public.normalize_booking_contact e planos.periodicity).
--
-- Consumidor real: src/components/client-subscriptions.tsx
--   supabase.rpc("lookup_client_subscriptions", { _contact, _code, _professional_id })
-- renderizado em src/routes/meus-agendamentos.tsx (rota pública, sem guard).
-- A chamada usa o cliente Supabase do navegador: papel anon quando não há
-- sessão e authenticated quando o visitante já está logado (mesma rota).
-- Por isso EXECUTE é concedido a anon e authenticated, igual ao contrato de
-- public.lookup_client_appointments(TEXT, TEXT).
--
-- CONTEXTO DE ESTABELECIMENTO OBRIGATÓRIO (auditoria §3):
--   * _professional_id NUNCA é confiado sozinho: ele apenas DELIMITA onde a
--     credencial (contato + código) é verificada. A verificação da credencial
--     e o vínculo cliente → assinatura → plano → estabelecimento acontecem
--     inteiramente dentro da função (server-side), com igualdade obrigatória
--     de professional_id em todas as junções. Chamar sem estabelecimento (NULL)
--     retorna vazio: não existe varredura global por contato+código.
--   * O estabelecimento precisa existir em public.profissionais; um UUID
--     inventado não retorna nada.
--
-- Sobre a assinatura legada de 2 argumentos criada em
-- 20260916000000_billing_and_payments.sql: ela existiria em PARALELO à nova
-- (ambiguidade no PostgREST — chamadas {_contact,_code} cairiam na antiga, que
-- faz varredura global sem estabelecimento). Por isso este arquivo substitui o
-- CORPO da versão legada mantendo a mesma assinatura (CREATE OR REPLACE não
-- altera nome/tipo de parâmetros): a legada passa a devolver sempre vazio,
-- preservando o contrato de retorno sem expor assinaturas de outros tenants.
--
-- EXECUTE: REVOKE de PUBLIC/anon/authenticated seguido de GRANT explícito
-- para anon e authenticated nas DUAS assinaturas (a legada já tinha GRANT de
-- 20260916; o corpo novo é inofensivo e manter a permissão evita erro de
-- chamadores antigos já publicados — eles apenas recebem lista vazia).
--
-- Segurança:
--   * SECURITY DEFINER com search_path = pg_catalog, public, pg_temp
--   * identidade = contato (telefone/e-mail normalizado) + access_code 6 dígitos
--   * cliente e assinatura obrigatoriamente do MESMO estabelecimento
--   * plano obrigatoriamente do mesmo estabelecimento
--   * rate limit global e por contato, depois da normalização
--   * retorna só colunas da interface; nenhum campo Stripe/snapshot
--   * sem DELETE/DROP/CREATE OR REPLACE de tabela
-- =====================================================================

BEGIN;

-- =====================================================================
-- 1. VERSÃO LEGADA (2 ARGUMENTOS) — sem contexto de estabelecimento,
--    agora retorna sempre vazio. Mesma assinatura, mesmo tipo de retorno.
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Contrato legado sem contexto de estabelecimento não pode varrer tenants.
  RETURN;
END;
$$;

-- =====================================================================
-- 2. VERSÃO NOVA (3 ARGUMENTOS) — estabelecimento obrigatório
-- =====================================================================

CREATE FUNCTION public.lookup_client_subscriptions(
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  pro_exists UUID;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  -- Sem estabelecimento não há consulta: nada é varrido por contato+código.
  IF _professional_id IS NULL THEN
    RETURN;
  END IF;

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

  -- Estabelecimento precisa existir (validação server-side do contexto).
  SELECT p.id INTO pro_exists
  FROM public.profissionais p
  WHERE p.id = _professional_id
  LIMIT 1;
  IF pro_exists IS NULL THEN RETURN; END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'sub_lookup', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_lookup', 20, interval '15 minutes') THEN RETURN; END IF;

  RETURN QUERY
    WITH matched_clients AS (
      -- Credencial verificada DENTRO do estabelecimento informado: o filtro
      -- nunca amplia resultado, só restringe ao tenant.
      SELECT c.id, c.professional_id
      FROM public.clientes c
      WHERE c.professional_id = _professional_id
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

-- =====================================================================
-- 3. EXECUTE — explícito nas duas assinaturas
-- =====================================================================

REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID)
  TO anon, authenticated;

COMMIT;
