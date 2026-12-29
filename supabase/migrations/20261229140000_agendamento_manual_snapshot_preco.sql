-- Item 10 da auditoria das 18 brechas (item 3): snapshot de preço do
-- agendamento manual recalculado no banco.
--
-- Problema: o agendamento manual do painel é insert direto via
-- PostgREST/RLS (app.agendamentos.tsx) e aceitava
-- service_snapshot_price_cents (e preco_cents dos itens_snapshot) do
-- front. Dono/equipe falsificava a própria receita (intra-tenant) com
-- um insert/update direto na API, sem passar pela tela.
--
-- Correção: trigger BEFORE INSERT OR UPDATE que, para papéis de cliente
-- (anon/authenticated), ignora o preço enviado e recalcula do catálogo:
-- preço do service_id + preço de cada item de itens_snapshot
-- (tipo servico/produto), sempre conferindo professional_id (tenant).
-- Item/serviço de outro estabelecimento ou inexistente: recusa.
-- preco_cents de cada item também é reescrito com o preço do banco.
--
-- Fora do alcance, de propósito:
--   * service_role/postgres: booking público, sinal/pré-pago (Stripe) e
--     book_with_subscription já calculam no servidor; o snapshot de
--     assinatura é 0 (billing_source='subscription') e não pode virar
--     preço de tabela. Papel cliente nem consegue gravar subscription
--     (trg_enforce_appointment_financial_fields recusa).
--   * UPDATE que não mexe em service_id/professional_id/itens_snapshot:
--     snapshot histórico fica congelado (preço mudou depois, status
--     concluído/cancelado não reescreve receita); tentativa de trocar só
--     o snapshot_price volta ao valor anterior.
--   * Desconto manual: não existe no fluxo manual (sem campo de
--     desconto/cupom/cashback na tela); nada a preservar. Cashback do
--     booking público é campo próprio (cashback_used_cents) e não reduz
--     o snapshot.
--
-- SECURITY INVOKER (como enforce_appointment_financial_fields): com
-- DEFINER, current_user seria sempre o owner e a checagem de papel
-- nunca dispararia. A leitura do catálogo passa pela RLS de quem
-- insere: dono lê o próprio catálogo inteiro; equipe lê o catálogo
-- público ativo — que é exatamente o que a tela manual oferece.
--
-- Nome do trigger começa com "agendamentos_" para rodar antes de
-- cashback_debito_agendamento_trg (ordem alfabética entre triggers
-- BEFORE INSERT): o teto do cashback confere contra o snapshot já
-- recalculado, não contra o valor enviado.
--
-- Idempotente: pode rodar mais de uma vez. NÃO aplicada por este
-- trabalho — aplicar junto do SQL manual pendente, antes ou junto da
-- publicação do front (o front continua enviando o total como reserva
-- pré-migração; depois dela, o banco é a verdade).

BEGIN;

CREATE OR REPLACE FUNCTION public.recalcular_snapshot_preco_agendamento()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  item JSONB;
  v_id UUID;
  v_preco INTEGER;
  v_total INTEGER;
  v_itens JSONB;
BEGIN
  -- Servidor (service_role) e funções SECURITY DEFINER confiáveis
  -- (book_with_subscription, current_user = owner) já decidem o preço.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Papel cliente com billing_source != 'single' é recusado pelo
  -- trigger financeiro; aqui só não recalcula por cima.
  IF NEW.billing_source IS DISTINCT FROM 'single' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.service_id IS NOT DISTINCT FROM OLD.service_id
     AND NEW.professional_id IS NOT DISTINCT FROM OLD.professional_id
     AND NEW.itens_snapshot IS NOT DISTINCT FROM OLD.itens_snapshot THEN
    -- Snapshot congelado: status/notas não reescrevem receita e trocar
    -- só o preço direto na API não pega.
    NEW.service_snapshot_price_cents := OLD.service_snapshot_price_cents;
    RETURN NEW;
  END IF;

  SELECT s.price_cents INTO v_preco
  FROM public.servicos s
  WHERE s.id = NEW.service_id
    AND s.professional_id = NEW.professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Serviço inválido para este estabelecimento.'
      USING ERRCODE = '42501';
  END IF;
  v_total := v_preco;

  IF NEW.itens_snapshot IS NULL
     OR jsonb_typeof(NEW.itens_snapshot) <> 'array'
     OR jsonb_array_length(NEW.itens_snapshot) > 50 THEN
    RAISE EXCEPTION 'Itens do agendamento inválidos.'
      USING ERRCODE = '22023';
  END IF;

  v_itens := '[]'::jsonb;
  FOR item IN SELECT value FROM jsonb_array_elements(NEW.itens_snapshot) LOOP
    IF jsonb_typeof(item) <> 'object'
       OR coalesce(item->>'tipo', '') NOT IN ('servico', 'produto')
       OR item->>'id' IS NULL THEN
      RAISE EXCEPTION 'Itens do agendamento inválidos.'
        USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_id := (item->>'id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Itens do agendamento inválidos.'
        USING ERRCODE = '22023';
    END;

    IF item->>'tipo' = 'servico' THEN
      SELECT s.price_cents INTO v_preco
      FROM public.servicos s
      WHERE s.id = v_id
        AND s.professional_id = NEW.professional_id;
    ELSE
      SELECT p.price_cents INTO v_preco
      FROM public.produtos p
      WHERE p.id = v_id
        AND p.professional_id = NEW.professional_id;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item inválido para este estabelecimento.'
        USING ERRCODE = '42501';
    END IF;

    v_total := v_total + v_preco;
    v_itens := v_itens || jsonb_build_array(
      item || jsonb_build_object('preco_cents', v_preco)
    );
  END LOOP;

  NEW.itens_snapshot := v_itens;
  NEW.service_snapshot_price_cents := v_total;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.recalcular_snapshot_preco_agendamento()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agendamentos_snapshot_preco_trg
  ON public.agendamentos;
CREATE TRIGGER agendamentos_snapshot_preco_trg
  BEFORE INSERT OR UPDATE ON public.agendamentos
  FOR EACH ROW
  EXECUTE FUNCTION public.recalcular_snapshot_preco_agendamento();

COMMIT;
