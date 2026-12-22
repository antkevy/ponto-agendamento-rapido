-- Estoque de produtos + correção da leitura pública da venda avulsa.
--
-- Idempotente: pode rodar mais de uma vez. O código publicado tolera o
-- schema ausente (sem controle de estoque, venda segue como antes), então
-- pode publicar antes de aplicar; aplique logo em seguida.
--
-- ATENÇÃO: produtos já cadastrados nascem com stock_quantity = 0
-- (esgotado) até o dono preencher o estoque em Catálogo > Produtos.
-- É proposital: ninguém vende o que não contou.

-- 1) Coluna de estoque.
ALTER TABLE public.produtos
  ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.produtos'::regclass
      AND conname = 'produtos_stock_quantity_check'
  ) THEN
    ALTER TABLE public.produtos
      ADD CONSTRAINT produtos_stock_quantity_check
      CHECK (stock_quantity >= 0 AND stock_quantity <= 999999);
  END IF;
END
$$;

COMMENT ON COLUMN public.produtos.stock_quantity IS
  'Estoque disponível para venda. 0 = esgotado. Decrementado atomicamente na confirmação do pagamento (decrement_product_stock).';

-- A página pública mostra Esgotado/restam N: leitura da coluna para
-- visitante anônimo E logado (o grant só para anon foi a causa do bug em
-- que o dono, logado, via a venda como desligada — ver item 4).
GRANT SELECT (stock_quantity) ON public.produtos TO anon, authenticated;

-- 2) Marca de atenção no pedido: pagamento confirmado mas estoque
-- insuficiente na hora de baixar (corrida/boleto tardio). O dono vê o
-- selo em Pedidos e decide repor ou reembolsar; nunca vendemos além do
-- estoque em silêncio nem deixamos o estoque negativo.
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS stock_attention boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stock_attention_reason text,
  ADD COLUMN IF NOT EXISTS stock_decremented_at timestamptz;

-- 3) Baixa atômica de estoque de um pedido pago.
-- - Tudo ou nada: se qualquer item não couber, nenhum item é baixado e o
--   pedido é marcado stock_attention (reembolso/reposição manual).
-- - Idempotente: stock_decremented_at + lock da linha do pedido fazem
--   webhook repetido/status concorrente baixarem uma única vez.
-- - Update condicional (stock_quantity >= quantidade) com lock das
--   linhas de produto em ordem fixa: corrida entre dois pagamentos pelo
--   último item tem exatamente um vencedor; o outro cai em atenção.
-- - Item cujo produto foi excluído (product_id null) é ignorado: o
--   snapshot do pedido continua válido e não há estoque para baixar.
CREATE OR REPLACE FUNCTION public.decrement_product_stock(p_pedido_id uuid)
RETURNS TABLE (ok boolean, missing jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pedido public.pedidos%ROWTYPE;
  v_item record;
  v_missing jsonb := '[]'::jsonb;
  v_stock integer;
BEGIN
  SELECT * INTO v_pedido
  FROM public.pedidos
  WHERE id = p_pedido_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, '[{"reason":"pedido_nao_encontrado"}]'::jsonb;
    RETURN;
  END IF;

  -- Já baixado numa confirmação anterior: sucesso idempotente.
  IF v_pedido.stock_decremented_at IS NOT NULL THEN
    RETURN QUERY SELECT true, '[]'::jsonb;
    RETURN;
  END IF;

  -- Primeira passada (com lock, ordem estável): confere todos os itens.
  FOR v_item IN
    SELECT pi.product_id, pi.name, pi.quantity
    FROM public.pedido_itens pi
    WHERE pi.pedido_id = p_pedido_id AND pi.product_id IS NOT NULL
    ORDER BY pi.product_id
  LOOP
    SELECT p.stock_quantity INTO v_stock
    FROM public.produtos p
    WHERE p.id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE; -- produto excluído entre o pedido e o pagamento
    END IF;

    IF v_stock < v_item.quantity THEN
      v_missing := v_missing || jsonb_build_object(
        'product_id', v_item.product_id,
        'name', v_item.name,
        'requested', v_item.quantity,
        'available', v_stock
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_missing) > 0 THEN
    UPDATE public.pedidos
    SET stock_attention = true,
        stock_attention_reason =
          'Pagamento confirmado sem estoque suficiente: ' || v_missing::text
    WHERE id = p_pedido_id;
    RETURN QUERY SELECT false, v_missing;
    RETURN;
  END IF;

  -- Segunda passada: baixa condicional item a item (defesa extra além do
  -- lock: mesmo sem lock, o WHERE impede estoque negativo).
  FOR v_item IN
    SELECT pi.product_id, pi.quantity
    FROM public.pedido_itens pi
    WHERE pi.pedido_id = p_pedido_id AND pi.product_id IS NOT NULL
    ORDER BY pi.product_id
  LOOP
    UPDATE public.produtos
    SET stock_quantity = stock_quantity - v_item.quantity
    WHERE id = v_item.product_id
      AND stock_quantity >= v_item.quantity;
    -- FOUND falso aqui só se o produto sumiu no meio (excluído): ignora.
  END LOOP;

  UPDATE public.pedidos
  SET stock_decremented_at = now(),
      stock_attention = false,
      stock_attention_reason = NULL
  WHERE id = p_pedido_id;

  RETURN QUERY SELECT true, '[]'::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.decrement_product_stock(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_product_stock(uuid)
  TO service_role;

-- 4) Correção do bug "ativei a venda e a página pública pede serviço":
-- as colunas de venda/entrega (e as do sinal Pix) tinham grant de SELECT
-- só para anon. Visitante logado usa o papel authenticated, cuja leitura
-- de profissionais é uma allowlist de colunas públicas sem essas colunas
-- (20260915000000_security_hardening) — a leitura falhava com permission
-- denied e o código caía no fallback "venda desligada". O código novo lê
-- a configuração pelo servidor (/api/store/config), mas o grant correto
-- fica registrado aqui para qualquer leitura direta futura.
-- Guardado por existência da coluna: deposit_* pode não estar aplicado.
DO $$
DECLARE
  v_col text;
BEGIN
  FOREACH v_col IN ARRAY ARRAY[
    'product_sales_enabled', 'delivery_enabled', 'delivery_fee_cents',
    'delivery_free_above_cents', 'delivery_eta_text', 'delivery_area_text',
    'deposit_enabled', 'deposit_type', 'deposit_value',
    'deposit_cancel_hours'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'profissionais'
        AND column_name = v_col
    ) THEN
      EXECUTE format(
        'GRANT SELECT (%I) ON public.profissionais TO anon, authenticated',
        v_col
      );
    END IF;
  END LOOP;
END
$$;
