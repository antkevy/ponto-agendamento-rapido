-- =====================================================================
-- Agendaí — Correções de segurança SQL/RLS (frente 2, 22/12/2026)
-- Idempotente. Aplicar no Supabase SQL Editor (inteiro, de uma vez).
--
-- Cobre os achados B-01, B-02 (parte SQL), B-03 e B-04 da auditoria
-- frente-b, mais o entitlement fail-closed:
--   1) AAL2 também na LEITURA das tabelas privadas (B-01), com backfill
--      de user_security para ninguém ficar trancado (B-11).
--   2) Remove teste1@gmail.com de platform_admins (B-02; o fallback por
--      e-mail no servidor é removido pela frente servidor — sem isso a
--      conta continua admin pelo código, não por esta tabela).
--   3) Booking público respeita a pausa do SaaS (B-04) via trigger
--      SECURITY DEFINER (sem conceder EXECUTE de saas_access_allowed a
--      anon — nenhum vazamento de boolean de assinatura alheia), com
--      extensão às tabelas que faltavam e UPDATE de profissionais.
--   4) commission_percent e reason (bloqueios) fora da leitura pública
--      (B-03): grant por coluna + RPCs de leitura do dono/equipe.
--   5) saas_access_allowed fail-closed: trial sem data = sem acesso;
--      active vencido além de 3 dias de margem = sem acesso;
--      past_due_since futuro é clampado para agora.
--
-- ATENÇÃO (front): depois desta migração, ler commission_percent/reason
-- direto da tabela falha para anon/authenticated. O painel deve trocar
-- para as RPCs get_my_employees / get_my_bloqueios /
-- get_my_employee_bloqueios (ver README da frente). A página pública
-- (/p/<slug>) já só lê colunas públicas e não muda.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Backfill de user_security (antes do gate de leitura)
--
-- session_is_compliant() (20261125140000) retorna FALSE sem linha em
-- user_security e TRUE para quem não tem MFA (mfa_enabled=false), ou
-- com MFA apenas em sessão AAL2. Sem backfill, conta antiga/importada
-- sem linha ficaria sem ler nem escrever (B-11).
-- Role do backfill espelha o desenho atual: 'admin' só para quem é dono
-- de um estabelecimento (promote_professional_owner), 'user' para os
-- demais — nunca escala ninguém. mfa_enabled nasce/sincroniza a partir
-- dos fatores TOTP verificados do Auth: flag true sem fator verificado
-- é beco sem saída (AAL2 impossível) e flag false com fator verificado
-- deixaria leitura AAL1 aberta para quem já faz TOTP no login.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_n INT;
BEGIN
  IF to_regclass('public.user_security') IS NULL
     OR to_regclass('auth.users') IS NULL THEN
    RETURN;
  END IF;

  IF to_regclass('auth.mfa_factors') IS NOT NULL THEN
    INSERT INTO public.user_security (user_id, role, mfa_enabled)
    SELECT
      u.id,
      CASE
        WHEN EXISTS (SELECT 1 FROM public.profissionais p WHERE p.user_id = u.id)
          THEN 'admin'
        ELSE 'user'
      END,
      EXISTS (
        SELECT 1 FROM auth.mfa_factors f
        WHERE f.user_id = u.id AND f.status = 'verified'
      )
    FROM auth.users u
    WHERE NOT EXISTS (
      SELECT 1 FROM public.user_security s WHERE s.user_id = u.id
    );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'user_security: backfill de % linha(s)', v_n;

    UPDATE public.user_security s
    SET mfa_enabled = EXISTS (
          SELECT 1 FROM auth.mfa_factors f
          WHERE f.user_id = s.user_id AND f.status = 'verified'
        ),
        updated_at = now()
    WHERE s.mfa_enabled IS DISTINCT FROM EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = s.user_id AND f.status = 'verified'
    );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'user_security: mfa_enabled sincronizado em % linha(s)', v_n;
  ELSE
    -- Ambiente sem auth.mfa_factors (ex.: testes de banco): sem MFA.
    INSERT INTO public.user_security (user_id, role, mfa_enabled)
    SELECT
      u.id,
      CASE
        WHEN EXISTS (SELECT 1 FROM public.profissionais p WHERE p.user_id = u.id)
          THEN 'admin'
        ELSE 'user'
      END,
      false
    FROM auth.users u
    WHERE NOT EXISTS (
      SELECT 1 FROM public.user_security s WHERE s.user_id = u.id
    );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE NOTICE 'user_security: backfill de % linha(s) (sem mfa_factors)', v_n;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------
-- 2) AAL2 na leitura das tabelas privadas (B-01)
--
-- Mesmo padrão das policies RESTRICTIVE de escrita de 20261125000000
-- (session_compliant_<tabela>_insert/update/delete), agora para SELECT.
-- Só TO authenticated: anon já não tem policy de leitura nessas tabelas
-- e service_role ignora RLS. Quem não tem MFA lê normalmente
-- (session_is_compliant()=true); quem tem MFA só lê em AAL2 — senha
-- vazada sozinha (AAL1) não lê mais clientes/agenda/financeiro.
-- O catálogo público (servicos/planos/produtos/funcionarios/horarios/
-- bloqueios e vínculos) NÃO ganha gate: a página pública continua
-- funcionando para visitante logado com MFA pendente.
-- user_security entra na lista: o fluxo de login decide o desafio TOTP
-- via supabase.auth.mfa (entrar.tsx), não lendo esta tabela; a leitura
-- da role em AAL1 falha fechada ('user') até concluir o MFA.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.session_is_compliant() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.session_is_compliant() TO authenticated;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'clientes', 'agendamentos', 'stripe_accounts',
    'saas_subscriptions', 'saas_payments',
    'customer_subscriptions', 'subscription_periods',
    'subscription_usage', 'payment_transactions', 'user_security'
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
END;
$$;

-- ---------------------------------------------------------------------
-- 3) Remove a conta de teste dos admins da plataforma (B-02)
--    anthonykevy@gmail.com permanece. O estabelecimento da conta de
--    teste (BarberShop) não é tocado — só o acesso de platform admin.
-- ---------------------------------------------------------------------
DELETE FROM public.platform_admins
WHERE lower(email) = 'teste1@gmail.com'
   OR user_id IN (
     SELECT id FROM auth.users WHERE lower(email) = 'teste1@gmail.com'
   );

-- ---------------------------------------------------------------------
-- 4) Entitlement fail-closed (espelho do TS da frente servidor)
--
--   - sem assinatura                       -> false
--   - trialing sem trial_ends_at           -> false (antes: true)
--   - active vencido há mais de 3 dias     -> false (margem p/ atraso de
--     webhook/renovação; active sem current_period_end continua true:
--     o status vem do Stripe via servidor e travar pagante por campo
--     não preenchido seria pior — conferir a query prévia no README)
--   - past_due: 7 dias de carência (decisão 2026-12-21) desde
--     past_due_since (ou fim do período); data futura é clampada para
--     agora, sem nenhuma data -> false
--   - canceled/expired: só até o fim do período pago; sem data -> false
--
-- EXECUTE revogado de PUBLIC/anon/authenticated: ninguém consulta o
-- status de assinatura de outro tenant via PostgREST (B-04). Quem chama
-- é o trigger SECURITY DEFINER abaixo (roda como dono da função) e o
-- servidor via service_role.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saas_access_allowed(p_professional_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(CASE
    WHEN s.id IS NULL THEN false
    WHEN s.status = 'trialing' THEN
      s.trial_ends_at IS NOT NULL AND s.trial_ends_at > now()
    WHEN s.status = 'active' THEN
      s.current_period_end IS NULL
      OR s.current_period_end > now() - interval '3 days'
    WHEN s.status = 'past_due' THEN
      LEAST(COALESCE(s.past_due_since, s.current_period_end), now())
        > now() - interval '7 days'
    WHEN s.status IN ('canceled', 'expired') THEN
      s.current_period_end IS NOT NULL AND s.current_period_end > now()
    ELSE false
  END, false)
  FROM (SELECT 1) one
  LEFT JOIN public.saas_subscriptions s ON s.professional_id = p_professional_id;
$$;

REVOKE ALL ON FUNCTION public.saas_access_allowed(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.saas_access_allowed(UUID) TO service_role;

-- ---------------------------------------------------------------------
-- 5) Pausa do SaaS vale também para o booking público (B-04)
--
-- Desenho escolhido: trigger (não policy). A policy de INSERT público
-- chamando saas_access_allowed exigiria EXECUTE para anon/authenticated
-- (a policy avalia a função com o privilégio do chamador), vazando um
-- oráculo de "este tenant está pausado?" para qualquer professional_id
-- público. O trigger é SECURITY DEFINER, então a checagem roda como
-- dono e a função continua revogada para clientes.
--
-- Quem é bloqueado: qualquer escrita vinda de JWT anon/authenticated
-- (booking público, painel do dono/equipe) quando o acesso do tenant
-- pausou. Quem nunca é bloqueado:
--   - service_role (rotas server/webhooks — elas checam o entitlement
--     no servidor; ex.: booking com assinatura/depósito pago não se
--     perde por pausa posterior ao pagamento);
--   - conexão direta ao banco sem JWT (SQL Editor/migrações:
--     auth.role() é NULL) — manutenção continua possível;
--   - platform admin autenticado (suporte);
--   - DELETE em cascata (pg_trigger_depth() > 1): apagar o negócio em
--     profissionais continua possível mesmo pausado (decisão consciente:
--     profissionais fica fora do bloqueio de DELETE; sem esta exceção a
--     cascata nas tabelas filhas bloquearia a exclusão na prática);
--   - cancelamento de agendamento (UPDATE só de status para
--     'cancelled', sem mudar tenant/horário): cliente sempre consegue
--     cancelar, mesmo com o estabelecimento pausado. Remarcar continua
--     bloqueado (é um novo agendamento).
--
-- Cobertura: as 8 tabelas originais + plano_servicos,
-- servicos_funcionario, disponibilidade_funcionario e
-- bloqueios_funcionario (professional_id derivado via plano/funcionário)
-- + UPDATE de profissionais (dono pausado não edita slug/telefone/tema;
-- INSERT fica livre para o onboarding e DELETE livre por decisão).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saas_block_writes_when_paused()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := auth.role();
  v_row JSONB;
  v_id UUID;
BEGIN
  IF v_role IS NULL OR v_role = 'service_role' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;

  IF TG_TABLE_NAME = 'agendamentos' AND TG_OP = 'UPDATE'
     AND (to_jsonb(OLD) ->> 'status') IS DISTINCT FROM 'cancelled'
     AND (to_jsonb(NEW) ->> 'status') = 'cancelled'
     AND (to_jsonb(NEW) ->> 'professional_id')
           IS NOT DISTINCT FROM (to_jsonb(OLD) ->> 'professional_id')
     AND (to_jsonb(NEW) ->> 'starts_at')
           IS NOT DISTINCT FROM (to_jsonb(OLD) ->> 'starts_at')
     AND (to_jsonb(NEW) ->> 'ends_at')
           IS NOT DISTINCT FROM (to_jsonb(OLD) ->> 'ends_at') THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.platform_admins WHERE user_id = auth.uid()
  ) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Confere o tenant de origem e de destino (UPDATE que move a linha
  -- entre estabelecimentos precisa dos dois liberados).
  FOREACH v_row IN ARRAY ARRAY[to_jsonb(NEW), to_jsonb(OLD)] LOOP
    IF v_row IS NULL THEN
      CONTINUE;
    END IF;

    IF TG_TABLE_NAME = 'profissionais' THEN
      v_id := (v_row ->> 'id')::uuid;
    ELSIF v_row ? 'professional_id' THEN
      v_id := (v_row ->> 'professional_id')::uuid;
    ELSIF v_row ? 'plan_id' THEN
      SELECT professional_id INTO v_id
      FROM public.planos WHERE id = (v_row ->> 'plan_id')::uuid;
    ELSIF v_row ? 'employee_id' THEN
      SELECT professional_id INTO v_id
      FROM public.funcionarios WHERE id = (v_row ->> 'employee_id')::uuid;
    ELSE
      v_id := NULL;
    END IF;

    IF v_id IS NOT NULL AND NOT public.saas_access_allowed(v_id) THEN
      IF auth.uid() IS NOT NULL AND public.is_owner_of_professional(v_id) THEN
        RAISE EXCEPTION
          'Plano do Agendaí pausado: regularize a assinatura para voltar a editar.'
          USING ERRCODE = 'P0001';
      ELSE
        RAISE EXCEPTION
          'Este estabelecimento está com a agenda online pausada no momento.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.saas_block_writes_when_paused()
  FROM PUBLIC, anon, authenticated;
-- Função só de trigger (limite do Essencial): idem, sem EXECUTE público.
REVOKE ALL ON FUNCTION public.saas_employee_limit()
  FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'servicos', 'planos', 'produtos', 'funcionarios', 'horarios',
    'bloqueios', 'clientes', 'agendamentos',
    'plano_servicos', 'servicos_funcionario',
    'disponibilidade_funcionario', 'bloqueios_funcionario'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS saas_block_writes ON public.%I', t);
      EXECUTE format(
        'CREATE TRIGGER saas_block_writes '
        || 'BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
        || 'FOR EACH ROW EXECUTE FUNCTION public.saas_block_writes_when_paused()',
        t
      );
    END IF;
  END LOOP;

  -- profissionais: só UPDATE (INSERT = onboarding, DELETE = decisão
  -- consciente de não prender os dados do dono).
  IF to_regclass('public.profissionais') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS saas_block_writes ON public.profissionais;
    CREATE TRIGGER saas_block_writes
      BEFORE UPDATE ON public.profissionais
      FOR EACH ROW EXECUTE FUNCTION public.saas_block_writes_when_paused();
  END IF;
END;
$$;

-- Trial nasce com o estabelecimento: sem isso, um cadastro novo (ainda
-- sem assinatura, trial criado preguiçosamente pelo servidor em
-- /api/saas/status) nasceria pausado para o trigger acima e travaria o
-- onboarding (UPDATE de profissionais, INSERT de serviço...). Espelha o
-- ensureTrial do servidor (plano Essencial, trial_days do plano).
-- Falha aqui nunca impede criar o estabelecimento: o ensureTrial do
-- servidor continua como rede de segurança.
CREATE OR REPLACE FUNCTION public.saas_create_trial_on_professional()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan_id UUID;
  v_trial_days INT;
BEGIN
  SELECT id, COALESCE(trial_days, 14) INTO v_plan_id, v_trial_days
  FROM public.saas_plans
  WHERE slug = 'essencial' AND is_active
  LIMIT 1;

  IF v_plan_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.saas_subscriptions
    (professional_id, saas_plan_id, status,
     trial_ends_at, current_period_start, current_period_end)
  SELECT NEW.id, v_plan_id, 'trialing',
         now() + make_interval(days => v_trial_days),
         now(),
         now() + make_interval(days => v_trial_days)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.saas_subscriptions s
    WHERE s.professional_id = NEW.id
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.saas_create_trial_on_professional()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS saas_create_trial ON public.profissionais;
CREATE TRIGGER saas_create_trial
  AFTER INSERT ON public.profissionais
  FOR EACH ROW EXECUTE FUNCTION public.saas_create_trial_on_professional();

-- ---------------------------------------------------------------------
-- 6) Colunas sensíveis fora da leitura pública (B-03)
--
-- funcionarios.commission_percent e bloqueios[.funcionario].reason
-- eram legíveis por qualquer anon (grant de tabela inteira + policy
-- pública). Grant por coluna não distingue dono de visitante (o papel
-- authenticated é o mesmo), então:
--   - anon/authenticated leem só as colunas públicas (lista montada do
--     catálogo, sem a coluna sensível — coluna nova futura nasce
--     ilegível até ganhar grant explícito, fail-closed);
--   - dono/equipe leem a coluna sensível pelas RPCs SECURITY DEFINER
--     abaixo, escopadas por is_owner_of_professional (dono + equipe,
--     mesmo escopo das policies de agenda) e session_is_compliant();
--   - escrita não muda: INSERT/UPDATE/DELETE continuam com os grants e
--     policies atuais (editar comissão/motivo segue direto na tabela;
--     RETURNING só das colunas públicas, como o front já faz com id).
--
-- A página pública já seleciona só colunas públicas (p.$slug.tsx:
-- funcionarios id/name/photo_url/is_active; bloqueios e
-- bloqueios_funcionario starts_at/ends_at) — nada muda para ela.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  v_cols TEXT;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('funcionarios', 'commission_percent'),
      ('bloqueios', 'reason'),
      ('bloqueios_funcionario', 'reason')
    ) AS t (tbl, sensitive_col)
  LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN
      CONTINUE;
    END IF;

    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO v_cols
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = r.tbl
      AND column_name <> r.sensitive_col;

    EXECUTE format(
      'REVOKE SELECT ON public.%I FROM PUBLIC, anon, authenticated', r.tbl
    );
    EXECUTE format(
      'GRANT SELECT (%s) ON public.%I TO anon, authenticated', v_cols, r.tbl
    );
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', r.tbl);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_employees(p_professional_id UUID)
RETURNS SETOF public.funcionarios
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT f.*
  FROM public.funcionarios f
  WHERE f.professional_id = p_professional_id
    AND public.is_owner_of_professional(p_professional_id)
    AND public.session_is_compliant()
  ORDER BY f.created_at;
$$;

CREATE OR REPLACE FUNCTION public.get_my_bloqueios(p_professional_id UUID)
RETURNS SETOF public.bloqueios
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.*
  FROM public.bloqueios b
  WHERE b.professional_id = p_professional_id
    AND public.is_owner_of_professional(p_professional_id)
    AND public.session_is_compliant()
  ORDER BY b.starts_at;
$$;

CREATE OR REPLACE FUNCTION public.get_my_employee_bloqueios(p_employee_id UUID)
RETURNS SETOF public.bloqueios_funcionario
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.*
  FROM public.bloqueios_funcionario b
  JOIN public.funcionarios f ON f.id = b.employee_id
  WHERE b.employee_id = p_employee_id
    AND public.is_owner_of_professional(f.professional_id)
    AND public.session_is_compliant()
  ORDER BY b.starts_at;
$$;

REVOKE ALL ON FUNCTION public.get_my_employees(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_bloqueios(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_employee_bloqueios(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_employees(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_bloqueios(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_employee_bloqueios(UUID) TO authenticated;

-- ---------------------------------------------------------------------
-- 7) Insert público de agendamento fechado (booking via servidor)
--
-- O agendamento público agora passa por POST /api/booking/create
-- (Turnstile + pausa do SaaS + preço do banco, service_role). A policy
-- anon/authenticated permitia insert direto via PostgREST sem captcha.
-- Substituta: INSERT só para dono/equipe autenticado (agendamento
-- manual do painel), escopado ao próprio estabelecimento.
-- ORDEM: aplicar somente depois do código novo publicado e provado.
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "public create agendamentos" ON public.agendamentos;
DROP POLICY IF EXISTS "owner team create agendamentos" ON public.agendamentos;
CREATE POLICY "owner team create agendamentos" ON public.agendamentos
  FOR INSERT TO authenticated
  WITH CHECK (public.is_owner_of_professional(professional_id));

COMMIT;

-- =====================================================================
-- Conferência opcional (rodar depois, fora da transação):
--
-- 1) Admins restantes (esperado: só anthonykevy@gmail.com):
--    SELECT email FROM public.platform_admins;
--
-- 2) Policies de leitura AAL2 (esperado: 10 linhas):
--    SELECT tablename, policyname FROM pg_policies
--    WHERE policyname LIKE 'session_compliant_%_select' ORDER BY 1;
--
-- 3) Colunas sensíveis sem grant para anon/authenticated (esperado: 0):
--    SELECT grantee, table_name, column_name
--    FROM information_schema.column_privileges
--    WHERE table_schema = 'public'
--      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
--      AND privilege_type = 'SELECT'
--      AND ((table_name = 'funcionarios' AND column_name = 'commission_percent')
--        OR (table_name IN ('bloqueios', 'bloqueios_funcionario')
--            AND column_name = 'reason'));
--
-- 4) Estabelecimentos sem assinatura (nascem pausados até o servidor
--    criar o trial — esperado: 0 ou só cadastros abandonados):
--    SELECT p.id, p.slug FROM public.profissionais p
--    WHERE NOT EXISTS (SELECT 1 FROM public.saas_subscriptions s
--                      WHERE s.professional_id = p.id);
-- =====================================================================
