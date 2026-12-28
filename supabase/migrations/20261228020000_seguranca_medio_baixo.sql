-- Zodyn — auditoria segurança médio/baixo 2026-12-27 (frente restante).
-- Idempotente: pode rodar mais de uma vez, inteiro de uma vez no
-- SQL Editor. Sem ela: rate-limit segue só local por isolate e o
-- convite de equipe responde 503 (falha fechada, sem conceder acesso).
-- Aplicar ANTES ou logo após publicar o código desta frente.
--
-- 1) Rate-limit distribuído sem infra nova (bucket atômico no Postgres)
-- 2) Convite de equipe com consentimento (team_invites pendente)
-- 3) MFA/AAL2 (session_is_compliant) nas tabelas novas que ficaram fora
--    da varredura de 20261222010000: push_subscriptions e
--    cashback_movimentos (+ reafirma pedidos/cupons, idempotente)

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Rate-limit distribuído
--
-- A chave chega já como SHA-256(escopo+IP) do Worker: nenhum IP cru.
-- Janela fixa por bucket; o upsert com lock de linha é o teto real
-- entre isolates/PoPs. Só service_role executa; anon/authenticated
-- não leem nem escrevem (RLS ligada, nenhuma policy).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 0
);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rate_limit_hit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
RETURNS TABLE (allowed boolean, retry_after_ms integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(p_window_ms, 1000) / 1000.0);
  v_start timestamptz;
  v_hits integer;
BEGIN
  IF p_key IS NULL OR length(p_key) < 16 OR length(p_key) > 128
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN
    RETURN QUERY SELECT false, GREATEST(p_window_ms, 1000);
    RETURN;
  END IF;

  INSERT INTO public.rate_limit_buckets AS b (key, window_start, hits)
  VALUES (p_key, v_now, 1)
  ON CONFLICT (key) DO UPDATE
    SET window_start = CASE
          WHEN b.window_start + v_window <= v_now THEN v_now
          ELSE b.window_start
        END,
        hits = CASE
          WHEN b.window_start + v_window <= v_now THEN 1
          ELSE b.hits + 1
        END
  RETURNING b.window_start, b.hits INTO v_start, v_hits;

  IF v_hits <= p_limit THEN
    RETURN QUERY SELECT true, 0;
  ELSE
    RETURN QUERY SELECT false,
      GREATEST(1000, CEIL(EXTRACT(EPOCH FROM (v_start + v_window - v_now)) * 1000)::integer);
  END IF;

  -- Limpeza oportunista barata (sem cron): ~1% das chamadas apaga
  -- buckets vencidos há mais de 1 dia.
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE window_start < v_now - interval '1 day';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rate_limit_hit(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer)
  TO service_role;

-- ---------------------------------------------------------------------
-- 2) Convite de equipe com consentimento
--
-- Só o hash SHA-256 do token (o token cru vai no link que o dono
-- compartilha). Uso único (accepted_at), expira em 7 dias, aceite só
-- autenticado com o mesmo e-mail (regra no Worker). RLS ligada sem
-- policy: só service_role (Worker) lê/escreve.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.team_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('editor', 'user')),
  token_hash text NOT NULL,
  invited_by uuid,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS team_invites_token_hash_uidx
  ON public.team_invites (token_hash);
-- No máximo um convite pendente por e-mail/estabelecimento.
CREATE UNIQUE INDEX IF NOT EXISTS team_invites_pending_uidx
  ON public.team_invites (professional_id, lower(email))
  WHERE accepted_at IS NULL;

ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_invites FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) MFA/AAL2 nas tabelas novas (restrictive session_is_compliant)
--
-- Mesmo padrão de 20261222010000: quem não tem MFA lê normalmente;
-- quem tem MFA só lê/apaga em AAL2 (senha vazada em AAL1 não lê
-- subscriptions push nem movimentos de cashback). service_role
-- ignora RLS, então Worker/cron não são afetados.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'session_is_compliant'
  ) THEN
    RAISE NOTICE 'session_is_compliant ausente: pulando policies MFA';
    RETURN;
  END IF;

  FOREACH t IN ARRAY ARRAY[
    'push_subscriptions', 'cashback_movimentos',
    'pedidos', 'pedido_itens', 'cupons', 'cupom_usos'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      'session_compliant_' || t || '_select', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT '
      || 'TO authenticated USING (public.session_is_compliant())',
      'session_compliant_' || t || '_select', t
    );
  END LOOP;

  -- push_subscriptions também tem DELETE do dono via authenticated.
  IF to_regclass('public.push_subscriptions') IS NOT NULL THEN
    DROP POLICY IF EXISTS session_compliant_push_subscriptions_delete
      ON public.push_subscriptions;
    CREATE POLICY session_compliant_push_subscriptions_delete
      ON public.push_subscriptions AS RESTRICTIVE FOR DELETE
      TO authenticated USING (public.session_is_compliant());
  END IF;
END;
$$;

COMMIT;

-- Conferências (rodar depois, esperado: 3 linhas de função/tabela e
-- policies restrictive nas tabelas existentes):
-- SELECT proname FROM pg_proc WHERE proname = 'rate_limit_hit';
-- SELECT tablename, policyname FROM pg_policies
--  WHERE policyname LIKE 'session_compliant_%' ORDER BY 1, 2;
-- SELECT relname, relrowsecurity FROM pg_class
--  WHERE relname IN ('rate_limit_buckets', 'team_invites');
