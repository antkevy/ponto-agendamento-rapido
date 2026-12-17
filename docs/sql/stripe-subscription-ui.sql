-- PREPARADO, NÃO EXECUTADO. Aplicar somente após o bootstrap Stripe existente.
-- Sem tabelas novas; preserva os triggers, snapshots e a cobrança SaaS existente.
BEGIN;

-- Salva plano + quantidades em UMA transação. SECURITY INVOKER preserva RLS/RBAC.
CREATE OR REPLACE FUNCTION public.save_customer_plan(
  _plan_id uuid, _professional_id uuid, _name text, _description text,
  _price_cents integer, _periodicity text, _is_active boolean,
  _image_url text, _services jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_old public.planos%ROWTYPE;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profissionais WHERE id = _professional_id AND user_id = auth.uid()
  ) OR coalesce(public.current_user_role(), 'user') NOT IN ('admin', 'editor') THEN
    RAISE EXCEPTION 'Sem permissão para editar planos.' USING ERRCODE = '42501';
  END IF;
  IF _plan_id IS NULL OR _name IS NULL OR length(btrim(_name)) NOT BETWEEN 2 AND 120
     OR _price_cents IS NULL OR _price_cents NOT BETWEEN 1 AND 999999999
     OR _periodicity IS NULL OR _periodicity NOT IN ('monthly', 'annually')
     OR _is_active IS NULL OR length(coalesce(_description, '')) > 2000 THEN
    RAISE EXCEPTION 'Dados do plano inválidos.' USING ERRCODE = '22023';
  END IF;
  IF _services IS NULL OR jsonb_typeof(_services) <> 'array' THEN
    RAISE EXCEPTION 'Selecione os serviços incluídos.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_services) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Selecione de 1 a 100 serviços.' USING ERRCODE = '22023';
  END IF;
  -- Tipos JSON estritos; não aceita strings numéricas, frações ou repetição.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_services) item
    WHERE jsonb_typeof(item) <> 'object'
       OR jsonb_typeof(item->'servico_id') IS DISTINCT FROM 'string'
       OR coalesce(item->>'servico_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(item->'quantidade') IS DISTINCT FROM 'number'
  ) THEN
    RAISE EXCEPTION 'Serviço ou quantidade inválidos.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_services) item
    WHERE (item->>'quantidade')::numeric NOT BETWEEN 1 AND 10000
       OR (item->>'quantidade')::numeric <> trunc((item->>'quantidade')::numeric)
  ) OR (SELECT count(DISTINCT (item->>'servico_id')::uuid) FROM jsonb_array_elements(_services) item) <> jsonb_array_length(_services) THEN
    RAISE EXCEPTION 'Quantidades inválidas ou serviços repetidos.' USING ERRCODE = '22023';
  END IF;
  -- Bloqueia concorrência inclusive na criação do mesmo UUID.
  PERFORM pg_advisory_xact_lock(hashtextextended(_plan_id::text, 41));
  SELECT * INTO v_old FROM public.planos WHERE id = _plan_id FOR UPDATE;
  IF FOUND AND v_old.professional_id <> _professional_id THEN
    RAISE EXCEPTION 'Plano não encontrado.' USING ERRCODE = '42501';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.servicos s JOIN jsonb_array_elements(_services) item ON s.id = (item->>'servico_id')::uuid
  WHERE s.professional_id = _professional_id AND (
    s.is_active OR EXISTS (SELECT 1 FROM public.plano_servicos ps WHERE ps.plan_id = _plan_id AND ps.servico_id = s.id)
  );
  IF v_count <> jsonb_array_length(_services) THEN
    RAISE EXCEPTION 'Os serviços devem pertencer ao estabelecimento.' USING ERRCODE = '22023';
  END IF;
  IF v_old.id IS NULL THEN
    INSERT INTO public.planos (id, professional_id, name, description, price_cents, periodicity, is_active, image_url)
    VALUES (_plan_id, _professional_id, btrim(_name), _description, _price_cents, _periodicity, _is_active, _image_url);
  ELSE
    UPDATE public.planos SET name = btrim(_name), description = _description,
      price_cents = _price_cents, periodicity = _periodicity, is_active = _is_active,
      image_url = _image_url,
      stripe_price_id = CASE WHEN price_cents <> _price_cents OR periodicity <> _periodicity
        THEN NULL ELSE stripe_price_id END
    WHERE id = _plan_id AND professional_id = _professional_id;
  END IF;
  DELETE FROM public.plano_servicos WHERE plan_id = _plan_id;
  INSERT INTO public.plano_servicos (plan_id, servico_id, quantidade)
    SELECT _plan_id, (item->>'servico_id')::uuid, (item->>'quantidade')::integer
    FROM jsonb_array_elements(_services) item;
  -- Não toca customer_subscriptions.contracted_allowances nem subscription_periods.
  RETURN _plan_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_customer_plan(uuid, uuid, text, text, integer, text, boolean, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_customer_plan(uuid, uuid, text, text, integer, text, boolean, text, jsonb) TO authenticated;

-- Helper read-only: authenticated callers remain restricted by RLS.
CREATE OR REPLACE FUNCTION public.subscription_display(_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', cs.id, 'client_name', c.name, 'client_phone', c.phone,
    'professional_business_name', p.business_name, 'plan_name', pl.name,
    'plan_periodicity', pl.periodicity, 'status', cs.status,
    'usage_allowed', cs.usage_allowed, 'current_period_end', cs.current_period_end,
    'cancel_at', cs.cancel_at,
    'periods', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', period.id,
        'period_start', period.period_start, 'period_end', period.period_end,
        'benefits', coalesce((
          SELECT jsonb_agg(jsonb_build_object('service_id', item.key,
            'name', coalesce(s.name, 'Serviço indisponível'),
            'quantity', item.value::integer,
            'used', coalesce(u.used, 0),
            'remaining', greatest(0, item.value::integer - coalesce(u.used, 0))) ORDER BY s.name)
          FROM jsonb_each_text(period.allowances) item
          LEFT JOIN public.servicos s ON s.id = item.key::uuid AND s.professional_id = cs.professional_id
          LEFT JOIN LATERAL (
            SELECT sum(su.quantity) AS used FROM public.subscription_usage su
            WHERE su.period_id = period.id AND su.subscription_id = cs.id AND su.servico_id = item.key::uuid
          ) u ON true
        ), '[]'::jsonb)) ORDER BY period.period_start DESC)
      FROM (SELECT sp.* FROM public.subscription_periods sp WHERE sp.subscription_id = cs.id
        ORDER BY sp.period_start DESC LIMIT 12) period
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'amount_cents', t.amount_cents,
        'status', t.status, 'created_at', t.created_at) ORDER BY t.created_at DESC)
      FROM (SELECT pt.id, pt.amount_cents, pt.status, pt.created_at FROM public.payment_transactions pt
        WHERE pt.subscription_id = cs.id AND pt.professional_id = cs.professional_id
          AND pt.subscription_type = 'customer' AND pt.provider = 'stripe'
        ORDER BY pt.created_at DESC LIMIT 10) t
    ), '[]'::jsonb)
  )
  FROM public.customer_subscriptions cs
  JOIN public.clientes c ON c.id = cs.client_id AND c.professional_id = cs.professional_id
  JOIN public.profissionais p ON p.id = cs.professional_id
  JOIN public.planos pl ON pl.id = cs.plan_id AND pl.professional_id = cs.professional_id
  WHERE cs.id = _id;
$$;
REVOKE ALL ON FUNCTION public.subscription_display(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.subscription_display(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.owner_subscription_dashboard(
  _professional_id uuid, _page integer DEFAULT 0, _filter text DEFAULT 'all', _search text DEFAULT ''
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
DECLARE v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.profissionais WHERE id = _professional_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF _page IS NULL OR _page NOT BETWEEN 0 AND 100000 OR _filter IS NULL
     OR _filter NOT IN ('all', 'active', 'past_due', 'canceled') OR length(coalesce(_search, '')) > 120 THEN
    RAISE EXCEPTION 'Filtro inválido.' USING ERRCODE = '22023';
  END IF;
  WITH filtered AS (
    SELECT cs.id, cs.created_at FROM public.customer_subscriptions cs
    JOIN public.clientes c ON c.id = cs.client_id AND c.professional_id = cs.professional_id
    JOIN public.planos pl ON pl.id = cs.plan_id AND pl.professional_id = cs.professional_id
    WHERE cs.professional_id = _professional_id
      AND (_filter = 'all' OR (_filter = 'active' AND cs.status IN ('active', 'trialing'))
        OR (_filter = 'past_due' AND cs.status IN ('past_due', 'unpaid'))
        OR (_filter = 'canceled' AND cs.status IN ('canceled', 'incomplete_expired')))
      AND (coalesce(_search, '') = '' OR strpos(lower(c.name || ' ' || c.phone || ' ' || pl.name), lower(_search)) > 0)
  ), paged AS (SELECT id, created_at FROM filtered ORDER BY created_at DESC, id LIMIT 20 OFFSET _page * 20)
  SELECT jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(public.subscription_display(id) ORDER BY created_at DESC, id) FROM paged), '[]'::jsonb),
    'total', (SELECT count(*) FROM filtered),
    'active', (SELECT count(*) FROM public.customer_subscriptions WHERE professional_id = _professional_id AND status IN ('active', 'trialing')),
    'overdue', (SELECT count(*) FROM public.customer_subscriptions WHERE professional_id = _professional_id AND status IN ('past_due', 'unpaid')),
    'received_cents', (SELECT coalesce(sum(amount_cents), 0) FROM public.payment_transactions
      WHERE professional_id = _professional_id AND subscription_type = 'customer' AND provider = 'stripe' AND status = 'confirmed')
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.owner_subscription_dashboard(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_subscription_dashboard(uuid, integer, text, text) TO authenticated;

-- Corrects the prepared lookup CTE to include the client name used by its SELECT.
CREATE OR REPLACE FUNCTION public.lookup_client_subscriptions(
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
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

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

  IF NOT public.check_contact_rate_limit('__global__', 'sub_lookup', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_lookup', 20, interval '15 minutes') THEN RETURN; END IF;

  RETURN QUERY
    WITH matched_clients AS (
      SELECT c.id, c.professional_id, c.name
      FROM public.clientes c
      WHERE (_professional_id IS NULL OR c.professional_id = _professional_id)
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

REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_client_subscriptions(TEXT, TEXT, UUID) TO service_role;


-- Reuses contact/code verification and global + contact rate limit of the existing lookup.
-- Never returns Stripe IDs, access codes, email, addresses or another tenant's customer.
CREATE OR REPLACE FUNCTION public.client_subscription_dashboard(_contact text, _code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_result jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(public.subscription_display(m.id)), '[]'::jsonb) INTO v_result
  FROM public.lookup_client_subscriptions(_contact, _code, NULL) m;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.client_subscription_dashboard(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.client_subscription_dashboard(text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_subscription_dashboard(text, text) TO service_role;
COMMIT;
