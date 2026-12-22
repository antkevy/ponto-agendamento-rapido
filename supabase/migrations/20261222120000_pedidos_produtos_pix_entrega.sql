-- Pedidos de produto na página pública: Pix/cartão via Stripe (conta
-- conectada) + entrega opcional configurada pelo dono.
--
-- Idempotente: pode rodar mais de uma vez. O código tolera o schema
-- ausente (venda desligada, painel de pedidos mostra "não instalado"),
-- então pode publicar antes de aplicar; aplique logo em seguida para
-- o recurso existir.

-- 1) Configuração do dono em profissionais (padrão deposit_*).
ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS product_sales_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_fee_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_free_above_cents integer,
  ADD COLUMN IF NOT EXISTS delivery_eta_text text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_area_text text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_delivery_fee_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_delivery_fee_check
      CHECK (delivery_fee_cents >= 0 AND delivery_fee_cents <= 10000000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_delivery_free_above_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_delivery_free_above_check
      CHECK (
        delivery_free_above_cents IS NULL
        OR (delivery_free_above_cents > 0 AND delivery_free_above_cents <= 10000000)
      );
  END IF;
END
$$;

-- A página pública lê a configuração para mostrar Comprar/entrega/taxa.
-- Grant por coluna aditivo, mesmo padrão do sinal (deposit_*).
GRANT SELECT (
  product_sales_enabled,
  delivery_enabled,
  delivery_fee_cents,
  delivery_free_above_cents,
  delivery_eta_text,
  delivery_area_text
) ON public.profissionais TO anon;

-- 2) Pedidos. Escrita só pelo servidor (service_role); o dono lê e avança
-- o status operacional dos seus pedidos pelo painel.
CREATE TABLE IF NOT EXISTS public.pedidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  client_name text NOT NULL,
  client_phone text NOT NULL,
  client_email text,
  method text NOT NULL DEFAULT 'retirada'
    CHECK (method IN ('retirada', 'entrega')),
  -- Endereço de entrega (snapshot; null em retirada).
  address_street text,
  address_number text,
  address_neighborhood text,
  address_complement text,
  address_reference text,
  address_city text,
  address_state text,
  subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents integer NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents >= 0),
  payment_status text NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'expired', 'refunded')),
  status text NOT NULL DEFAULT 'novo'
    CHECK (status IN (
      'novo', 'preparando', 'saiu_para_entrega', 'pronto_para_retirada',
      'entregue', 'retirado', 'cancelado'
    )),
  stripe_checkout_session_id text,
  stripe_payment_intent_id text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pedido_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES public.pedidos(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.produtos(id) ON DELETE SET NULL,
  -- Snapshot: o pedido não muda se o produto for editado/excluído depois.
  name text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 99),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pedidos_professional_created_idx
  ON public.pedidos (professional_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pedidos_stripe_session_idx
  ON public.pedidos (stripe_checkout_session_id)
  WHERE stripe_checkout_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pedido_itens_pedido_idx
  ON public.pedido_itens (pedido_id);

-- updated_at automático.
CREATE OR REPLACE FUNCTION public.pedidos_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS pedidos_touch_updated_at ON public.pedidos;
CREATE TRIGGER pedidos_touch_updated_at
  BEFORE UPDATE ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.pedidos_touch_updated_at();

-- 3) RLS fechada: dono lê/atualiza os seus; ninguém insere pelo cliente
-- (checkout cria via service_role no Worker). MFA: mesma barreira
-- restritiva das tabelas privadas (session_is_compliant), se existir.
ALTER TABLE public.pedidos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedido_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner read pedidos" ON public.pedidos;
CREATE POLICY "owner read pedidos" ON public.pedidos
  FOR SELECT TO authenticated
  USING (
    professional_id IN (
      SELECT id FROM public.profissionais WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "owner update pedidos" ON public.pedidos;
CREATE POLICY "owner update pedidos" ON public.pedidos
  FOR UPDATE TO authenticated
  USING (
    professional_id IN (
      SELECT id FROM public.profissionais WHERE user_id = auth.uid()
    )
  )
  WITH CHECK (
    professional_id IN (
      SELECT id FROM public.profissionais WHERE user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "owner read pedido_itens" ON public.pedido_itens;
CREATE POLICY "owner read pedido_itens" ON public.pedido_itens
  FOR SELECT TO authenticated
  USING (
    pedido_id IN (
      SELECT p.id FROM public.pedidos p
      JOIN public.profissionais pr ON pr.id = p.professional_id
      WHERE pr.user_id = auth.uid()
    )
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'session_is_compliant'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'pedidos'
        AND policyname = 'pedidos_mfa_compliant_select'
    ) THEN
      CREATE POLICY pedidos_mfa_compliant_select ON public.pedidos
        AS RESTRICTIVE FOR SELECT TO authenticated
        USING (public.session_is_compliant());
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'pedido_itens'
        AND policyname = 'pedido_itens_mfa_compliant_select'
    ) THEN
      CREATE POLICY pedido_itens_mfa_compliant_select ON public.pedido_itens
        AS RESTRICTIVE FOR SELECT TO authenticated
        USING (public.session_is_compliant());
    END IF;
  END IF;
END
$$;

REVOKE ALL ON public.pedidos FROM anon;
REVOKE ALL ON public.pedido_itens FROM anon;
GRANT SELECT, UPDATE ON public.pedidos TO authenticated;
GRANT SELECT ON public.pedido_itens TO authenticated;
