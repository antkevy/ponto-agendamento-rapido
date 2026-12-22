-- =====================================================================
-- Agendaí — RBAC dentro do tenant: clientes/agendamentos + dono (B-05)
-- Idempotente e transacional. Aplicar no Supabase SQL Editor (inteiro,
-- de uma vez) ou pela cadeia de migrações. NÃO aplicar antes de ler o
-- README da frente (mudança de comportamento para a equipe 'user').
--
-- Problema (auditoria frente-b, B-05): as policies de clientes
-- ("owner manage clientes", FOR ALL) e agendamentos (update/delete)
-- usam is_owner_of_professional, que desde 20261215000000 inclui
-- team_members. Os triggers de RBAC do catálogo
-- (require_editor_role/require_admin_role, 20260806000000) NÃO cobrem
-- clientes/agendamentos. Resultado: funcionário convidado com role
-- 'user' (menor privilégio) apaga a base de clientes e a agenda, e um
-- funcionário promovido a 'admin' pode rebaixar o dono do negócio via
-- set_user_role (versão 20261125000000), travando o catálogo dele.
--
-- Correção, no mesmo desenho do RBAC do catálogo (trigger que levanta
-- exceção, não policy que filtra em silêncio — policy faria UPDATE/
-- DELETE retornar 0 linhas sem erro e a UI mostraria sucesso, que foi
-- exatamente o bug corrigido em 20261218000000):
--   1) UPDATE em clientes/agendamentos: dono do negócio OU equipe com
--      role 'editor'/'admin'. Role 'user' lê e cria (INSERT intacto:
--      agendamento manual e cadastro de cliente pela recepção seguem
--      funcionando), mas não altera.
--   2) DELETE em clientes/agendamentos: dono do negócio OU equipe com
--      role 'admin'. Nem 'editor' apaga (igual ao catálogo).
--   3) set_user_role: ninguém rebaixa quem é dono de um negócio
--      (profissionais.user_id) para fora de 'admin' por esta RPC.
--      Como a própria RPC já impede mexer na própria role, na prática
--      o dono só perde 'admin' por SQL manual/plataforma — nunca por
--      um funcionário-admin. Promover um dono que esteja abaixo de
--      'admin' continua permitido (reparo).
--   4) Backfill: dono de negócio com role <> 'admin' volta a 'admin'
--      (espelha promote_professional_owner; cobre quem já foi
--      rebaixado pelo furo e o dono 'editor', que hoje nem apaga
--      item do catálogo). Idempotente: segunda execução é no-op.
--
-- Quem NÃO é bloqueado pelo trigger (current_user <> 'authenticated'):
--   - service_role (booking server-side /api/booking/create, webhooks,
--     rotas de depósito/assinatura): current_user = 'service_role';
--   - RPCs SECURITY DEFINER validadas por código de acesso
--     (client_cancel_appointment/client_reschedule_appointment,
--     auto_link_client): dentro da função definer current_user é o
--     dono da função, mesmo se quem chamou está logado com role
--     'user'. O cliente final continua cancelando/remarcando;
--   - SQL Editor/migrações (current_user = postgres, sem JWT);
--   - DELETE em cascata (pg_trigger_depth() > 1): apagar o negócio em
--     profissionais continua apagando clientes/agenda junto (a policy
--     de profissionais já exige ser o dono).
-- Quem é bloqueado: escrita direta via PostgREST/painel com JWT
-- authenticated cuja role global não alcança o mínimo — mesmo que a
-- pessoa seja da equipe do tenant (a policy continua exigindo
-- is_owner_of_professional; o trigger só acrescenta o piso de role).
--
-- Ressalva conhecida (fora do escopo, desenho atual): a role é GLOBAL
-- (user_security.role), não por tenant. Um 'admin' de outro negócio
-- que seja membro da equipe aqui também apaga aqui — igual ao RBAC do
-- catálogo hoje. Corrigir isso é migração própria (role por
-- team_members).
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Helpers
--
-- can_write_tenant_data: responde só sobre o próprio chamador
-- (auth.uid()), então conceder EXECUTE a authenticated não vaza nada
-- de terceiros. SECURITY DEFINER para enxergar profissionais/
-- team_members/user_security sem depender dos grants de coluna do
-- chamador. O trigger abaixo é SECURITY INVOKER de propósito: é o
-- current_user dele que distingue escrita direta (authenticated) de
-- service_role/RPC definer/SQL Editor.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_business_owner(_professional_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = _professional_id
      AND p.user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_business_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_business_owner(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_write_tenant_data(
  _professional_id uuid,
  _action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    -- Dono do negócio sempre pode, mesmo se a role global dele tiver
    -- sido rebaixada antes desta migração (o backfill do item 4
    -- também corrige a role; isto é a segunda trava).
    public.is_business_owner(_professional_id)
    OR (
      public.is_owner_of_professional(_professional_id)
      AND CASE _action
        WHEN 'update' THEN public.current_user_role() IN ('admin', 'editor')
        WHEN 'delete' THEN public.current_user_role() = 'admin'
        ELSE false
      END
    );
$$;
REVOKE ALL ON FUNCTION public.can_write_tenant_data(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_tenant_data(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------
-- 2) Trigger de RBAC em clientes/agendamentos (UPDATE editor+, DELETE
--    admin; dono sempre). INSERT fica de fora de propósito (ver
--    cabeçalho): recepção 'user' continua criando agendamento manual
--    e cliente; o booking público já é server-side desde
--    20261222010000.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_tenant_data_rbac()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- Só escrita direta de usuário logado passa pelo piso de role.
  -- service_role, RPC definer (dono da função), SQL Editor e
  -- migrações têm outro current_user e já passaram pelas próprias
  -- validações (ver cabeçalho).
  IF current_user <> 'authenticated' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Cascata (ex.: apagar o negócio): quem autorizou foi a policy da
  -- tabela pai; não travar a exclusão nas filhas.
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Origem e destino: mover a linha para outro tenant exige poder
    -- escrever nos dois.
    IF NOT public.can_write_tenant_data(OLD.professional_id, 'update')
       OR NOT public.can_write_tenant_data(NEW.professional_id, 'update') THEN
      RAISE EXCEPTION
        'Permissão negada: alterar clientes/agendamentos exige perfil de editor ou administrador.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.can_write_tenant_data(OLD.professional_id, 'delete') THEN
      RAISE EXCEPTION
        'Permissão negada: apenas administradores podem excluir clientes/agendamentos.'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;
-- Função de trigger: sem EXECUTE para anon/PUBLIC. authenticated
-- recebe EXECUTE porque a função é INVOKER e dispara na sessão do
-- usuário logado (chamada direta fora de trigger não faz nada útil:
-- TG_OP é NULL e ela só retorna COALESCE(NEW, OLD), ambos NULL).
REVOKE ALL ON FUNCTION public.enforce_tenant_data_rbac() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_tenant_data_rbac() TO authenticated;

DROP TRIGGER IF EXISTS trg_rbac_update_clientes ON public.clientes;
CREATE TRIGGER trg_rbac_update_clientes
  BEFORE UPDATE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_data_rbac();

DROP TRIGGER IF EXISTS trg_rbac_delete_clientes ON public.clientes;
CREATE TRIGGER trg_rbac_delete_clientes
  BEFORE DELETE ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_data_rbac();

DROP TRIGGER IF EXISTS trg_rbac_update_agendamentos ON public.agendamentos;
CREATE TRIGGER trg_rbac_update_agendamentos
  BEFORE UPDATE ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_data_rbac();

DROP TRIGGER IF EXISTS trg_rbac_delete_agendamentos ON public.agendamentos;
CREATE TRIGGER trg_rbac_delete_agendamentos
  BEFORE DELETE ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_data_rbac();

-- ---------------------------------------------------------------------
-- 3) set_user_role: funcionário-admin não rebaixa o dono.
--    Base idêntica à versão vigente (20261125000000: admin, não a si
--    mesmo, role válida, mesmo negócio via team_members) + a trava
--    do dono. A trava olha qualquer negócio do alvo, não só o
--    compartilhado: a role é global, então rebaixar o dono de outro
--    estabelecimento travaria aquele negócio também.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_user_role(p_user_id uuid, p_role text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_role() <> 'admin' OR p_user_id = auth.uid() THEN
    RETURN false;
  END IF;
  IF p_role NOT IN ('admin', 'editor', 'user') THEN
    RETURN false;
  END IF;
  -- Dono de negócio não sai de 'admin' por esta RPC (quem chama nunca
  -- é o próprio dono aqui: auto-alteração já retornou false acima).
  -- Promover dono abaixo de 'admin' segue permitido (reparo).
  IF p_role <> 'admin' AND EXISTS (
    SELECT 1 FROM public.profissionais p WHERE p.user_id = p_user_id
  ) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.team_members mine
    JOIN public.team_members target
      ON target.professional_id = mine.professional_id
    WHERE mine.user_id = auth.uid() AND target.user_id = p_user_id
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.user_security
  SET role = p_role, updated_at = now()
  WHERE user_id = p_user_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------
-- 4) Backfill: dono de negócio é 'admin' (repara rebaixamento pelo
--    furo e o dono 'editor' que o promote_professional_owner não
--    promovia, pois ele só promove quem está em 'user').
-- ---------------------------------------------------------------------
DO $$
DECLARE
  v_n int;
BEGIN
  IF to_regclass('public.user_security') IS NULL
     OR to_regclass('public.profissionais') IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.user_security s
  SET role = 'admin', updated_at = now()
  WHERE s.role <> 'admin'
    AND EXISTS (
      SELECT 1 FROM public.profissionais p WHERE p.user_id = s.user_id
    );
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'user_security: % dono(s) restaurado(s) para admin', v_n;
END;
$$;

COMMIT;

-- =====================================================================
-- Conferência opcional (rodar depois, fora da transação):
--
-- 1) Triggers novos (esperado: 4 linhas):
--    SELECT tgrelid::regclass AS tabela, tgname
--    FROM pg_trigger
--    WHERE tgname LIKE 'trg_rbac_%clientes'
--       OR tgname LIKE 'trg_rbac_%agendamentos'
--    ORDER BY 1, 2;
--
-- 2) Nenhum dono abaixo de admin (esperado: 0):
--    SELECT count(*) FROM public.user_security s
--    WHERE s.role <> 'admin'
--      AND EXISTS (SELECT 1 FROM public.profissionais p
--                  WHERE p.user_id = s.user_id);
--
-- 3) set_user_role com a trava do dono (esperado: true):
--    SELECT pg_get_functiondef('public.set_user_role(uuid,text)'::regprocedure)
--           LIKE '%profissionais%';
-- =====================================================================
