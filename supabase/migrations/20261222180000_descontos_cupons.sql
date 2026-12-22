-- Descontos da venda de produtos: Pix, quantidade mínima e cupons.
--
-- Idempotente: pode rodar mais de uma vez. O código publicado tolera o
-- schema ausente (sem desconto/cupom, painel de Cupons mostra "não
-- instalado"), então pode publicar antes de aplicar; aplique logo em
-- seguida para o recurso existir.
--
-- Ordem de aplicação no servidor (src/lib/discounts.ts):
-- quantidade mínima → cupom → Pix, sempre sobre o restante, taxa de
-- entrega fora dos descontos, desconto total <= subtotal e total do
-- pedido >= R$ 0,50.

-- 1) Configuração do dono em profissionais (padrão product_sales_*).
ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS pix_discount_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pix_discount_percent numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS qty_discount_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS qty_discount_min_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS qty_discount_type text NOT NULL DEFAULT 'percent',
  ADD COLUMN IF NOT EXISTS qty_discount_value numeric(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_pix_discount_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_pix_discount_check
      CHECK (pix_discount_percent >= 0 AND pix_discount_percent <= 90);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_qty_discount_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_qty_discount_check
      CHECK (
        qty_discount_min_quantity >= 0 AND qty_discount_min_quantity <= 999
        AND qty_discount_type IN ('percent', 'fixed')
        AND qty_discount_value >= 0
        AND (qty_discount_type <> 'percent' OR qty_discount_value <= 90)
        AND (qty_discount_type <> 'fixed' OR qty_discount_value <= 10000000)
      );
  END IF;
END
$$;

-- A página pública mostra preço no Pix / desconto por quantidade:
-- grant por coluna para anon E authenticated (só anon foi a causa do
-- bug em que o dono logado via a venda como desligada).
GRANT SELECT (
  pix_discount_enabled,
  pix_discount_percent,
  qty_discount_enabled,
  qty_discount_min_quantity,
  qty_discount_type,
  qty_discount_value
) ON public.profissionais TO anon, authenticated;

-- 2) Snapshot dos descontos no pedido (o pedido não muda se o dono
-- editar a configuração ou o cupom depois).
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS qty_discount_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS coupon_id uuid,
  ADD COLUMN IF NOT EXISTS coupon_code text,
  ADD COLUMN IF NOT EXISTS coupon_discount_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pix_discount_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_total_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_choice text,
  ADD COLUMN IF NOT EXISTS coupon_attention boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS coupon_attention_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pedidos'::regclass
      AND conname = 'pedidos_discounts_check'
  ) THEN
    ALTER TABLE public.pedidos
      ADD CONSTRAINT pedidos_discounts_check
      CHECK (
        qty_discount_cents >= 0 AND coupon_discount_cents >= 0
        AND pix_discount_cents >= 0 AND discount_total_cents >= 0
        AND discount_total_cents <= subtotal_cents
        AND (payment_choice IS NULL OR payment_choice IN ('pix', 'outros'))
      );
  END IF;
END
$$;

-- 3) Cupons do estabelecimento. Código único por estabelecimento,
-- case-insensitive (índice em upper(code); o código grava em maiúsculas).
CREATE TABLE IF NOT EXISTS public.cupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (char_length(code) BETWEEN 2 AND 40),
  discount_type text NOT NULL DEFAULT 'percent'
    CHECK (discount_type IN ('percent', 'fixed')),
  -- percent: 0–100 (casas decimais ok); fixed: centavos.
  discount_value numeric(12,2) NOT NULL CHECK (discount_value > 0),
  starts_at timestamptz,
  ends_at timestamptz,
  usage_limit integer CHECK (usage_limit IS NULL OR usage_limit > 0),
  per_client_limit integer CHECK (per_client_limit IS NULL OR per_client_limit > 0),
  min_subtotal_cents integer NOT NULL DEFAULT 0 CHECK (min_subtotal_cents >= 0),
  scope text NOT NULL DEFAULT 'produtos'
    CHECK (scope IN ('produtos', 'servicos', 'tudo')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at),
  CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CHECK (discount_type <> 'fixed' OR discount_value <= 10000000)
);

CREATE UNIQUE INDEX IF NOT EXISTS cupons_professional_code_uidx
  ON public.cupons (professional_id, upper(code));
CREATE INDEX IF NOT EXISTS cupons_professional_idx
  ON public.cupons (professional_id, created_at DESC);

-- FK do snapshot do pedido para o cupom (SET NULL: excluir o cupom não
-- apaga o histórico do pedido; coupon_code continua no snapshot).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.pedidos'::regclass
      AND conname = 'pedidos_coupon_id_fkey'
  ) THEN
    ALTER TABLE public.pedidos
      ADD CONSTRAINT pedidos_coupon_id_fkey
      FOREIGN KEY (coupon_id) REFERENCES public.cupons(id) ON DELETE SET NULL;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS pedidos_coupon_pending_idx
  ON public.pedidos (coupon_id, created_at DESC)
  WHERE coupon_id IS NOT NULL AND payment_status = 'pending';

-- 4) Usos de cupom: uma linha por pedido PAGO (registro só após a
-- confirmação do pagamento, via register_coupon_use). pedido_id único
-- = webhook repetido não conta duas vezes.
CREATE TABLE IF NOT EXISTS public.cupom_usos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.cupons(id) ON DELETE CASCADE,
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  pedido_id uuid NOT NULL UNIQUE REFERENCES public.pedidos(id) ON DELETE CASCADE,
  client_phone text,
  client_email text,
  discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cupom_usos_coupon_idx
  ON public.cupom_usos (coupon_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cupom_usos_coupon_phone_idx
  ON public.cupom_usos (coupon_id, client_phone)
  WHERE client_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS cupom_usos_coupon_email_idx
  ON public.cupom_usos (coupon_id, client_email)
  WHERE client_email IS NOT NULL;

-- updated_at automático nos cupons.
CREATE OR REPLACE FUNCTION public.cupons_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cupons_touch_updated_at ON public.cupons;
CREATE TRIGGER cupons_touch_updated_at
  BEFORE UPDATE ON public.cupons
  FOR EACH ROW EXECUTE FUNCTION public.cupons_touch_updated_at();

-- 5) Registro atômico do uso após o pagamento confirmado.
-- - Lock da linha do cupom: duas confirmações simultâneas serializam;
--   quem passar do limite total/por cliente NÃO entra em cupom_usos e
--   o pedido é marcado coupon_attention (já está pago: o dono decide
--   honrar ou reembolsar — nunca contamos além do limite em silêncio).
-- - Idempotente por pedido_id (webhook repetido/status concorrente).
-- - Validade/escopo/valor mínimo foram conferidos no checkout; aqui
--   só os limites, que são a parte que muda com o tempo.
CREATE OR REPLACE FUNCTION public.register_coupon_use(p_pedido_id uuid)
RETURNS TABLE (ok boolean, reason text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pedido public.pedidos%ROWTYPE;
  v_cupom public.cupons%ROWTYPE;
  v_total integer;
  v_client integer;
BEGIN
  SELECT * INTO v_pedido FROM public.pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND OR v_pedido.coupon_id IS NULL THEN
    RETURN QUERY SELECT true, 'sem_cupom'::text;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.cupom_usos WHERE pedido_id = p_pedido_id) THEN
    RETURN QUERY SELECT true, 'ja_registrado'::text;
    RETURN;
  END IF;

  SELECT * INTO v_cupom FROM public.cupons WHERE id = v_pedido.coupon_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE public.pedidos
    SET coupon_attention = true,
        coupon_attention_reason = 'Cupom excluído antes da confirmação do pagamento.'
    WHERE id = p_pedido_id;
    RETURN QUERY SELECT false, 'cupom_excluido'::text;
    RETURN;
  END IF;

  IF v_cupom.usage_limit IS NOT NULL THEN
    SELECT count(*) INTO v_total FROM public.cupom_usos WHERE coupon_id = v_cupom.id;
    IF v_total >= v_cupom.usage_limit THEN
      UPDATE public.pedidos
      SET coupon_attention = true,
          coupon_attention_reason =
            'Pagamento confirmado além do limite total do cupom ' || v_cupom.code || '.'
      WHERE id = p_pedido_id;
      RETURN QUERY SELECT false, 'esgotado'::text;
      RETURN;
    END IF;
  END IF;

  IF v_cupom.per_client_limit IS NOT NULL THEN
    SELECT count(*) INTO v_client
    FROM public.cupom_usos
    WHERE coupon_id = v_cupom.id
      AND (
        (v_pedido.client_phone IS NOT NULL AND client_phone = v_pedido.client_phone)
        OR (v_pedido.client_email IS NOT NULL AND client_email = lower(v_pedido.client_email))
      );
    IF v_client >= v_cupom.per_client_limit THEN
      UPDATE public.pedidos
      SET coupon_attention = true,
          coupon_attention_reason =
            'Pagamento confirmado além do limite por cliente do cupom ' || v_cupom.code || '.'
      WHERE id = p_pedido_id;
      RETURN QUERY SELECT false, 'limite_cliente'::text;
      RETURN;
    END IF;
  END IF;

  INSERT INTO public.cupom_usos (
    coupon_id, professional_id, pedido_id, client_phone, client_email, discount_cents
  ) VALUES (
    v_cupom.id, v_pedido.professional_id, p_pedido_id,
    v_pedido.client_phone, lower(v_pedido.client_email), v_pedido.coupon_discount_cents
  )
  ON CONFLICT (pedido_id) DO NOTHING;

  RETURN QUERY SELECT true, 'registrado'::text;
END;
$$;

REVOKE ALL ON FUNCTION public.register_coupon_use(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_coupon_use(uuid)
  TO service_role;

-- 6) RLS: dono gerencia os próprios cupons e lê os usos; cliente
-- público NÃO lê cupons direto (validação só pelo servidor, que não
-- expõe a lista de códigos). MFA restritiva igual às outras tabelas
-- privadas, se session_is_compliant existir.
ALTER TABLE public.cupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cupom_usos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner all cupons" ON public.cupons;
CREATE POLICY "owner all cupons" ON public.cupons
  FOR ALL TO authenticated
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

DROP POLICY IF EXISTS "owner read cupom_usos" ON public.cupom_usos;
CREATE POLICY "owner read cupom_usos" ON public.cupom_usos
  FOR SELECT TO authenticated
  USING (
    professional_id IN (
      SELECT id FROM public.profissionais WHERE user_id = auth.uid()
    )
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'session_is_compliant') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'cupons'
        AND policyname = 'cupons_mfa_compliant_select'
    ) THEN
      CREATE POLICY cupons_mfa_compliant_select ON public.cupons
        AS RESTRICTIVE FOR SELECT TO authenticated
        USING (public.session_is_compliant());
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'cupom_usos'
        AND policyname = 'cupom_usos_mfa_compliant_select'
    ) THEN
      CREATE POLICY cupom_usos_mfa_compliant_select ON public.cupom_usos
        AS RESTRICTIVE FOR SELECT TO authenticated
        USING (public.session_is_compliant());
    END IF;
  END IF;
END
$$;

REVOKE ALL ON public.cupons FROM anon;
REVOKE ALL ON public.cupom_usos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cupons TO authenticated;
GRANT SELECT ON public.cupom_usos TO authenticated;
