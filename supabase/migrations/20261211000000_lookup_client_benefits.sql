-- =====================================================================
-- Agendaí — consulta dos benefícios do cliente final (tela "Minhas
-- assinaturas"). Seção §13 da segunda revisão. Aditiva.
-- =====================================================================
--
-- Mesmo modelo de segurança das demais RPCs públicas:
--   * _professional_id obrigatório (sem contexto → vazio, sem varredura);
--   * credencial (contato normalizado + código) verificada DENTRO do tenant;
--   * período sempre o snapshot contratado e, em atraso de pagamento, só
--     ciclo já pago;
--   * quantity/used/reserved/remaining derivados do ledger
--     (released devolve o crédito; reserved e consumed ocupam);
--   * rate limit depois da normalização; retorno sem dados Stripe.

BEGIN;

CREATE FUNCTION public.lookup_client_benefits(
  _professional_id UUID,
  _contact TEXT,
  _code TEXT
)
RETURNS TABLE(
  subscription_id UUID,
  plan_name TEXT,
  subscription_status TEXT,
  period_end TIMESTAMPTZ,
  grace_usage_days INT,
  service_id UUID,
  service_name TEXT,
  quantity INT,
  used INT,
  reserved INT,
  remaining INT
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  v_client_id UUID;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF _professional_id IS NULL OR contact_norm = '' OR code_norm IS NULL
     OR length(code_norm) <> 6 OR code_norm !~ '^[0-9]{6}$' THEN
    RETURN;
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RETURN; END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN RETURN; END IF;
  END IF;

  IF NOT public.check_contact_rate_limit('__global__', 'sub_benefits', 400, interval '15 minutes') THEN RETURN; END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_benefits', 20, interval '15 minutes') THEN RETURN; END IF;

  SELECT c.id INTO v_client_id
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND (
      (is_email AND public.normalize_booking_contact(c.email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(c.phone) = contact_norm)
    )
  LIMIT 1;
  IF v_client_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
    SELECT cs.id,
           pl.name,
           cs.status,
           sp.period_end,
           coalesce(sp.grace_usage_days, 0),
           s.id,
           s.name,
           q.quantity,
           least(coalesce(u.consumed, 0), q.quantity)::INT,
           least(coalesce(u.reserved, 0), greatest(q.quantity - coalesce(u.consumed, 0), 0))::INT,
           greatest(
             q.quantity - least(coalesce(u.consumed, 0), q.quantity)
             - least(coalesce(u.reserved, 0), greatest(q.quantity - coalesce(u.consumed, 0), 0)),
             0
           )::INT
    FROM public.customer_subscriptions cs
    JOIN public.planos pl
      ON pl.id = cs.plan_id
     AND pl.professional_id = cs.professional_id
    JOIN LATERAL (
      SELECT sp2.id, sp2.period_end, sp2.allowances, sp2.grace_usage_days
      FROM public.subscription_periods sp2
      WHERE sp2.subscription_id = cs.id
        AND sp2.status = 'open'
        AND now() >= sp2.period_start
        AND now() < sp2.period_end + make_interval(days => coalesce(sp2.grace_usage_days, 0))
        AND (
          cs.status IN ('active', 'trialing')
          OR sp2.period_end <= coalesce(cs.current_period_start, now())
        )
      ORDER BY sp2.period_start DESC
      LIMIT 1
    ) sp ON TRUE
    JOIN LATERAL (
      SELECT item.key AS servico_id, (item.value::NUMERIC)::INT AS quantity
      FROM jsonb_each(
        CASE
          WHEN public.is_valid_allowance_map(sp.allowances) THEN sp.allowances
          ELSE '{}'::jsonb
        END
      ) AS item(key, value)
      WHERE public.is_valid_allowance_map(sp.allowances)
        AND item.key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND jsonb_typeof(item.value) = 'number'
    ) q ON TRUE
    JOIN public.servicos s
      ON s.id = q.servico_id::UUID
     AND s.professional_id = cs.professional_id
    LEFT JOIN LATERAL (
      SELECT
        coalesce(sum(su.quantity) FILTER (WHERE su.status = 'consumed'), 0)::BIGINT AS consumed,
        coalesce(sum(su.quantity) FILTER (WHERE su.status = 'reserved'), 0)::BIGINT AS reserved
      FROM public.subscription_usage su
      WHERE su.subscription_id = cs.id
        AND su.period_id = sp.id
        AND su.servico_id = q.servico_id::UUID
        AND su.status <> 'released'
    ) u ON TRUE
    WHERE cs.professional_id = _professional_id
      AND cs.client_id = v_client_id
      AND CASE
            WHEN cs.cancel_at IS NOT NULL THEN now() < cs.cancel_at
            ELSE cs.canceled_at IS NULL
          END
    ORDER BY pl.name, s.name;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_client_benefits(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_client_benefits(UUID, TEXT, TEXT)
  TO anon, authenticated;

COMMIT;
