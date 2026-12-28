-- =====================================================================
-- Zodyn — RBAC por tenant + cashback atômico (auditoria alto/seguro)
--
-- APLICAR MANUALMENTE no Supabase (SQL Editor, arquivo inteiro de uma
-- vez, ou pela cadeia de migrações). O app publicado NÃO depende desta
-- migração para funcionar: sem ela, vale o comportamento atual (role
-- global + débito de cashback conferido no Worker). Com ela:
--
-- 1) RBAC por tenant: a role deixa de ser global (user_security.role)
--    e passa a valer por estabelecimento (team_members.role). Antes,
--    um 'admin'/'editor' de OUTRO negócio que fosse membro 'user'
--    aqui escrevia/apagava catálogo, clientes e agenda daqui, porque
--    os triggers só olhavam a role global. Agora:
--      - dono do negócio = admin do próprio tenant, sempre;
--      - equipe: write (insert/update) exige editor|admin NESTE
--        tenant; delete exige admin NESTE tenant;
--      - set_user_role/list_team_members operam no tenant compartilhado;
--      - convite novo já grava team_members.role (app publicado).
--    Backfill: role atual de cada membro vira a role dele em cada
--    tenant de que participa (dono = admin). Ninguém perde acesso que
--    já tinha; o vazamento entre tenants é que fecha.
--
-- 2) Cashback atômico: débito com advisory lock por
--    (estabelecimento, telefone) + conferência de saldo dentro da
--    mesma transação. Antes, dois débitos simultâneos liam o mesmo
--    saldo e os dois passavam (saldo negativo), e o débito do pedido
--    pago nem conferia saldo. Agora:
--      - agendamento: lock + saldo + teto do valor, senão exceção
--        (a criação falha antes de confirmar, como já era);
--      - pedido: reserva na criação (lock + saldo menos reservas
--        pending de 35 min) — checkout simultâneo com o mesmo saldo
--        falha antes de abrir o Stripe; no pagamento, débito com
--        lock limitado ao saldo (nunca negativo; pagamento já feito
--        no Stripe não é travado por corrida de cashback);
--      - cashback_used_cents não muda por UPDATE direto de usuário
--        logado (só os fluxos do Worker/service_role gravam);
--      - cashback_saldo só executável por service_role.
--
-- Idempotente e transacional. Quem não é bloqueado pelos triggers de
-- catálogo: service_role, RPC SECURITY DEFINER, SQL Editor/migrações
-- (current_user <> 'authenticated') e DELETE em cascata.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) team_members.role + backfill
-- ---------------------------------------------------------------------
ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.team_members'::regclass
      AND conname = 'team_members_role_check'
  ) THEN
    ALTER TABLE public.team_members
      ADD CONSTRAINT team_members_role_check
      CHECK (role IN ('admin', 'editor', 'user'));
  END IF;
END $$;

-- Dono é admin do próprio tenant.
UPDATE public.team_members tm
SET role = 'admin'
FROM public.profissionais p
WHERE p.id = tm.professional_id AND p.user_id = tm.user_id;

-- Demais membros herdam a role global atual naquele tenant (sem
-- rebaixar quem já foi ajustado por tenant numa execução anterior:
-- só preenche quem continua no padrão 'user' com global maior).
UPDATE public.team_members tm
SET role = s.role
FROM public.user_security s
WHERE s.user_id = tm.user_id
  AND tm.role = 'user'
  AND s.role IN ('admin', 'editor');

-- Novo negócio / troca de dono: vínculo nasce admin.
CREATE OR REPLACE FUNCTION public.sync_team_member_owner()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    INSERT INTO public.team_members (professional_id, user_id, role)
    VALUES (NEW.id, NEW.user_id, 'admin')
    ON CONFLICT (professional_id, user_id) DO UPDATE SET role = 'admin';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_team_member_owner() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2) Role do chamador NESTE tenant
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tenant_role(_professional_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM public.profissionais p
      WHERE p.id = _professional_id AND p.user_id = auth.uid()
    ) THEN 'admin'
    ELSE (
      SELECT tm.role FROM public.team_members tm
      WHERE tm.professional_id = _professional_id AND tm.user_id = auth.uid()
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.tenant_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_role(uuid) TO authenticated;

-- clientes/agendamentos já usam can_write_tenant_data (20261222020000):
-- trocar a role global pela role do tenant fecha o vazamento lá.
CREATE OR REPLACE FUNCTION public.can_write_tenant_data(
  _professional_id uuid,
  _action text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(CASE _action
    WHEN 'update' THEN public.tenant_role(_professional_id) IN ('admin', 'editor')
    WHEN 'delete' THEN public.tenant_role(_professional_id) = 'admin'
    ELSE false
  END, false);
$$;
REVOKE ALL ON FUNCTION public.can_write_tenant_data(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_tenant_data(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------
-- 3) Trigger de catálogo por tenant (substitui require_editor/admin
--    globais nas tabelas de catálogo; planos mantém a função especial
--    de sincronização Stripe, atualizada abaixo)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tenant_id_from_row(_row jsonb)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v uuid;
BEGIN
  IF _row ? 'professional_id' AND nullif(_row ->> 'professional_id', '') IS NOT NULL THEN
    RETURN (_row ->> 'professional_id')::uuid;
  END IF;
  IF _row ? 'employee_id' AND nullif(_row ->> 'employee_id', '') IS NOT NULL THEN
    SELECT professional_id INTO v FROM public.funcionarios
    WHERE id = (_row ->> 'employee_id')::uuid;
    RETURN v;
  END IF;
  IF _row ? 'service_id' AND nullif(_row ->> 'service_id', '') IS NOT NULL THEN
    SELECT professional_id INTO v FROM public.servicos
    WHERE id = (_row ->> 'service_id')::uuid;
    RETURN v;
  END IF;
  IF _row ? 'plan_id' AND nullif(_row ->> 'plan_id', '') IS NOT NULL THEN
    SELECT professional_id INTO v FROM public.planos
    WHERE id = (_row ->> 'plan_id')::uuid;
    RETURN v;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tenant_id_from_row(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_tenant_catalog_rbac()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_action text := CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'update' END;
  v_old uuid;
  v_new uuid;
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old := public.tenant_id_from_row(to_jsonb(OLD));
    IF v_old IS NULL OR NOT public.can_write_tenant_data(v_old, v_action) THEN
      RAISE EXCEPTION
        'Permissão negada: esta ação exige perfil de editor ou administrador neste estabelecimento.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new := public.tenant_id_from_row(to_jsonb(NEW));
    IF v_new IS NULL OR NOT public.can_write_tenant_data(v_new, 'update') THEN
      RAISE EXCEPTION
        'Permissão negada: esta ação exige perfil de editor ou administrador neste estabelecimento.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_tenant_catalog_rbac() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_tenant_catalog_rbac() TO authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'servicos', 'produtos', 'funcionarios', 'horarios', 'bloqueios',
    'servicos_funcionario', 'disponibilidade_funcionario',
    'bloqueios_funcionario', 'plano_servicos', 'cupons'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_rbac_write_%I ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_rbac_write_%I BEFORE INSERT OR UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_catalog_rbac()', t, t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_rbac_delete_%I ON public.%I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_rbac_delete_%I BEFORE DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_catalog_rbac()', t, t);
  END LOOP;
  -- planos: delete por tenant; write continua na função especial abaixo.
  IF to_regclass('public.planos') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_rbac_delete_planos ON public.planos';
    EXECUTE 'CREATE TRIGGER trg_rbac_delete_planos BEFORE DELETE ON public.planos
               FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_catalog_rbac()';
  END IF;
END $$;

-- Planos: sincronização Stripe (GUC) intacta; escrita direta exige
-- editor/admin NESTE tenant; service_role/SQL (sem auth.uid) passa.
CREATE OR REPLACE FUNCTION public.require_plan_stripe_sync_or_editor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('agendai.plan_stripe_sync', true) = 'on' THEN
    IF TG_OP <> 'UPDATE' THEN
      RAISE EXCEPTION 'Permissão negada: sincronização Stripe só altera planos existentes.';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.professional_id IS DISTINCT FROM OLD.professional_id
       OR NEW.name IS DISTINCT FROM OLD.name
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
       OR NEW.image_url IS DISTINCT FROM OLD.image_url
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.requires_account IS DISTINCT FROM OLD.requires_account
       OR NEW.grace_usage_days IS DISTINCT FROM OLD.grace_usage_days
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Permissão negada: sincronização Stripe só pode alterar product/price/periodicity.';
    END IF;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF COALESCE(public.tenant_role(NEW.professional_id) NOT IN ('admin', 'editor'), true) THEN
    RAISE EXCEPTION 'Permissão negada: esta ação exige perfil de editor ou administrador neste estabelecimento.';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.require_plan_stripe_sync_or_editor() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) Gestão de equipe no tenant (set_user_role / list_team_members)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_user_role(p_user_id uuid, p_role text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_shared uuid[];
BEGIN
  IF p_user_id = auth.uid() OR p_role NOT IN ('admin', 'editor', 'user') THEN
    RETURN false;
  END IF;
  -- Dono de negócio não sai de admin por esta RPC (role global legada
  -- e role do tenant dele continuam admin).
  IF p_role <> 'admin' AND EXISTS (
    SELECT 1 FROM public.profissionais p WHERE p.user_id = p_user_id
  ) THEN
    RETURN false;
  END IF;
  -- Tenants compartilhados onde quem chama é dono/admin do tenant.
  SELECT array_agg(tm.professional_id) INTO v_shared
  FROM public.team_members tm
  WHERE tm.user_id = p_user_id
    AND public.tenant_role(tm.professional_id) = 'admin';
  IF v_shared IS NULL OR array_length(v_shared, 1) = 0 THEN
    RETURN false;
  END IF;
  UPDATE public.team_members
  SET role = p_role
  WHERE user_id = p_user_id AND professional_id = ANY (v_shared);
  -- Legado user_security só acompanha se o alvo não participa de
  -- nenhum outro tenant (senão a role global mentiria nos outros).
  IF NOT EXISTS (
    SELECT 1 FROM public.team_members
    WHERE user_id = p_user_id AND NOT (professional_id = ANY (v_shared))
  ) THEN
    UPDATE public.user_security
    SET role = p_role, updated_at = now()
    WHERE user_id = p_user_id;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_team_members()
RETURNS TABLE(
  user_id uuid,
  email text,
  role text,
  mfa_enabled boolean,
  password_changed_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.team_members mine
    WHERE mine.user_id = auth.uid()
      AND public.tenant_role(mine.professional_id) = 'admin'
  ) THEN
    RAISE EXCEPTION 'Permissão negada: apenas administradores podem listar usuários.';
  END IF;

  RETURN QUERY
  SELECT DISTINCT ON (tm.user_id)
    tm.user_id, u.email::text, tm.role, s.mfa_enabled, s.password_changed_at
  FROM public.team_members tm
  JOIN auth.users u ON u.id = tm.user_id
  LEFT JOIN public.user_security s ON s.user_id = tm.user_id
  WHERE public.tenant_role(tm.professional_id) = 'admin'
  ORDER BY tm.user_id,
    CASE tm.role WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END,
    u.email;
END;
$$;
REVOKE ALL ON FUNCTION public.list_team_members() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_team_members() TO authenticated;

-- ---------------------------------------------------------------------
-- 5) Cashback atômico
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cashback_lock(p_professional uuid, p_telefone text)
RETURNS void
LANGUAGE sql VOLATILE SET search_path = public
AS $$
  SELECT pg_advisory_xact_lock(
    hashtextextended(
      p_professional::text || ':' || regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'),
      0
    )
  );
$$;
REVOKE ALL ON FUNCTION public.cashback_lock(uuid, text) FROM PUBLIC, anon, authenticated;

-- Saldo só para o Worker (service_role): cliente não consulta saldo
-- de terceiros direto no PostgREST.
REVOKE ALL ON FUNCTION public.cashback_saldo(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cashback_saldo(uuid, text) TO service_role;

-- Débito do agendamento: lock + saldo + teto, na mesma transação.
CREATE OR REPLACE FUNCTION public.cashback_debito_agendamento()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.cashback_used_cents, 0) > 0 THEN
    IF NEW.cashback_used_cents > COALESCE(NEW.service_snapshot_price_cents, 0) THEN
      RAISE EXCEPTION 'Cashback maior que o valor do agendamento';
    END IF;
    PERFORM public.cashback_lock(NEW.professional_id, NEW.client_phone);
    IF public.cashback_saldo(NEW.professional_id, NEW.client_phone) < NEW.cashback_used_cents THEN
      RAISE EXCEPTION 'Saldo de cashback insuficiente';
    END IF;
    INSERT INTO public.cashback_movimentos
      (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, agendamento_id, descricao)
    VALUES (NEW.professional_id, regexp_replace(NEW.client_phone, '\D', '', 'g'),
      NEW.client_name, 'debito', NEW.cashback_used_cents, NEW.id, 'Cashback usado no agendamento')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

-- Reserva do pedido na criação: saldo menos reservas pending recentes
-- do mesmo cliente. Dois checkouts simultâneos com o mesmo saldo: o
-- segundo falha aqui, antes de abrir sessão no Stripe.
CREATE OR REPLACE FUNCTION public.cashback_reserva_pedido()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_reservado integer;
BEGIN
  IF COALESCE(NEW.cashback_used_cents, 0) > 0 THEN
    PERFORM public.cashback_lock(NEW.professional_id, NEW.client_phone);
    SELECT COALESCE(SUM(cashback_used_cents), 0) INTO v_reservado
    FROM public.pedidos
    WHERE professional_id = NEW.professional_id
      AND regexp_replace(client_phone, '\D', '', 'g')
          = regexp_replace(NEW.client_phone, '\D', '', 'g')
      AND payment_status = 'pending'
      AND created_at >= now() - interval '35 minutes'
      AND id <> NEW.id;
    IF public.cashback_saldo(NEW.professional_id, NEW.client_phone)
         < NEW.cashback_used_cents + v_reservado THEN
      RAISE EXCEPTION 'Saldo de cashback insuficiente';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.cashback_reserva_pedido() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cashback_reserva_pedido_trg ON public.pedidos;
CREATE TRIGGER cashback_reserva_pedido_trg
  BEFORE INSERT ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_reserva_pedido();

-- Pedido pago: débito com lock, limitado ao saldo (nunca negativo).
-- O desconto já foi dado no Stripe; travar o "pago" por corrida de
-- cashback deixaria pedido pago preso em pending. A reserva acima é
-- quem impede a corrida no caminho normal.
CREATE OR REPLACE FUNCTION public.cashback_pedido_pago()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_enabled boolean; v_percent numeric; v_credit integer; v_debit integer;
BEGIN
  IF NEW.payment_status = 'paid' AND (OLD.payment_status IS DISTINCT FROM 'paid') THEN
    IF COALESCE(NEW.cashback_used_cents, 0) > 0 THEN
      PERFORM public.cashback_lock(NEW.professional_id, NEW.client_phone);
      v_debit := LEAST(
        NEW.cashback_used_cents,
        GREATEST(public.cashback_saldo(NEW.professional_id, NEW.client_phone), 0)
      );
      IF v_debit > 0 THEN
        INSERT INTO public.cashback_movimentos
          (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, pedido_id, descricao)
        VALUES (NEW.professional_id, regexp_replace(NEW.client_phone, '\D', '', 'g'),
          NEW.client_name, 'debito', v_debit, NEW.id,
          CASE WHEN v_debit < NEW.cashback_used_cents
            THEN 'Cashback usado no pedido (parcial: saldo insuficiente na confirmação)'
            ELSE 'Cashback usado no pedido' END)
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
    SELECT cashback_enabled, cashback_percent INTO v_enabled, v_percent
      FROM public.profissionais WHERE id = NEW.professional_id;
    IF v_enabled AND COALESCE(v_percent, 0) > 0 THEN
      v_credit := floor(COALESCE(NEW.total_cents, 0) * v_percent / 100);
      IF v_credit > 0 THEN
        INSERT INTO public.cashback_movimentos
          (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, pedido_id, descricao)
        VALUES (NEW.professional_id, regexp_replace(NEW.client_phone, '\D', '', 'g'),
          NEW.client_name, 'credito', v_credit, NEW.id, 'Cashback do pedido')
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- cashback_used_cents não é editável por UPDATE direto de usuário
-- logado (fabricaria débito/crédito sem movimento correspondente).
CREATE OR REPLACE FUNCTION public.cashback_used_immutable()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user = 'authenticated'
     AND NEW.cashback_used_cents IS DISTINCT FROM OLD.cashback_used_cents THEN
    RAISE EXCEPTION 'Permissão negada: cashback usado não é editável.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.cashback_used_immutable() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cashback_used_immutable() TO authenticated;
DROP TRIGGER IF EXISTS cashback_used_immutable_agendamentos ON public.agendamentos;
CREATE TRIGGER cashback_used_immutable_agendamentos
  BEFORE UPDATE OF cashback_used_cents ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_used_immutable();
DROP TRIGGER IF EXISTS cashback_used_immutable_pedidos ON public.pedidos;
CREATE TRIGGER cashback_used_immutable_pedidos
  BEFORE UPDATE OF cashback_used_cents ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_used_immutable();

COMMIT;

-- =====================================================================
-- Conferência opcional (rodar depois, fora da transação):
--
-- 1) Roles por tenant (dono sempre admin):
--    SELECT tm.professional_id, tm.user_id, tm.role,
--           (p.user_id = tm.user_id) AS dono
--    FROM public.team_members tm
--    JOIN public.profissionais p ON p.id = tm.professional_id
--    ORDER BY 1, 4 DESC;
--
-- 2) Triggers de catálogo por tenant (esperado: write+delete por tabela):
--    SELECT tgrelid::regclass AS tabela, tgname FROM pg_trigger
--    WHERE tgname LIKE 'trg_rbac_%' ORDER BY 1, 2;
--
-- 3) Nenhum saldo de cashback negativo:
--    SELECT professional_id, cliente_telefone,
--           SUM(CASE WHEN tipo = 'credito' THEN valor_cents ELSE -valor_cents END) AS saldo
--    FROM public.cashback_movimentos
--    GROUP BY 1, 2 HAVING SUM(CASE WHEN tipo = 'credito' THEN valor_cents ELSE -valor_cents END) < 0;
-- =====================================================================
