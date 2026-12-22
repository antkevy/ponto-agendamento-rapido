-- Fecha o bypass do GUC agendai.subscription_booking no insert de
-- agendamentos.
--
-- Problema: enforce_appointment_financial_fields (20261208024041) liberava
-- os campos financeiros (billing_source='subscription',
-- covered_amount_cents, service_list_price_cents,
-- customer_subscription_id) quando current_setting(
-- 'agendai.subscription_booking') = 'on'. GUC customizado pode ser setado
-- por qualquer sessão (set_config), então desde que a migração
-- 20261222010000 trocou a policy pública de insert pela policy
-- "owner team create agendamentos" (authenticated, dono/equipe), o dono
-- conseguia inserir agendamento financeiro falsificando o GUC via
-- PostgREST/SQL, sem passar por book_with_subscription.
--
-- Correção: a decisão passa a ser pelo papel efetivo (current_user), não
-- pelo GUC:
--   * anon/authenticated: campos financeiros sempre recusados, com ou sem
--     GUC. Insert manual do painel continua single/coberto 0/sem lista/
--     sem assinatura.
--   * service_role (servidor) e o dono da função dentro de
--     book_with_subscription (SECURITY DEFINER: current_user vira o owner,
--     postgres) continuam passando — é o único caminho legítimo de
--     billing_source='subscription'.
-- A função deixa de ser SECURITY DEFINER: com definer, current_user seria
-- sempre o owner e a checagem de papel nunca dispararia. Como invoker,
-- current_user reflete quem está inserindo (ou o owner, quando o insert
-- acontece dentro de uma função SECURITY DEFINER confiável).
-- O set_config('agendai.subscription_booking','on') dentro de
-- book_with_subscription vira inofensivo/ignorado; não precisa remover.
--
-- Idempotente: pode rodar mais de uma vez.

BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_appointment_financial_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF coalesce(NEW.service_snapshot_price_cents, 0) < 0 THEN
    RAISE EXCEPTION 'service_snapshot_price_cents não pode ser negativo.'
      USING ERRCODE = '42501';
  END IF;

  -- Papéis de cliente (PostgREST): nunca escrevem campo financeiro,
  -- independente de qualquer GUC que a sessão tenha setado.
  IF current_user IN ('anon', 'authenticated') THEN
    IF NEW.billing_source IS DISTINCT FROM 'single' THEN
      RAISE EXCEPTION 'billing_source só pode ser single em inserção pública; subscription exige book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    IF coalesce(NEW.covered_amount_cents, 0) <> 0 THEN
      RAISE EXCEPTION 'covered_amount_cents não pode ser informado em inserção pública.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.service_list_price_cents IS NOT NULL THEN
      RAISE EXCEPTION 'service_list_price_cents não pode ser informado em inserção pública.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.customer_subscription_id IS NOT NULL THEN
      RAISE EXCEPTION 'customer_subscription_id não pode ser informado em inserção pública.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.enforce_appointment_financial_fields()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_appointment_financial_fields
  ON public.agendamentos;
CREATE TRIGGER trg_enforce_appointment_financial_fields
  BEFORE INSERT ON public.agendamentos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_appointment_financial_fields();

-- Achado ao validar o caminho legítimo: book_with_subscription
-- (20261208024041) declara RETURNS TABLE(id, access_code) e faz
-- INSERT ... RETURNING id, access_code — "id" é ambíguo entre a coluna e
-- o parâmetro OUT, e o plpgsql aborta com 'column reference "id" is
-- ambiguous' no insert. Ou seja, o booking com benefício nunca completava
-- com o corpo que está no repo. use_column resolve RETURNING para as
-- colunas (parâmetros são _-prefixados e locais v_*, sem outra colisão),
-- sem recriar a função nem divergir do corpo aplicado.
DO $$
BEGIN
  IF to_regprocedure(
    'public.book_with_subscription(uuid,uuid,text,text,uuid,uuid,timestamptz,timestamptz,text,text,text,text)'
  ) IS NOT NULL THEN
    ALTER FUNCTION public.book_with_subscription(
      UUID, UUID, TEXT, TEXT, UUID, UUID,
      TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
    ) SET plpgsql.variable_conflict TO use_column;
  END IF;
END $$;

COMMIT;
