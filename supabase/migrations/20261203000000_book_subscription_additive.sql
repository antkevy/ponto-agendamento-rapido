-- Agendaí — funções de assinatura do cliente final (aditivo).
-- NÃO EXECUTADO. Nenhuma alteração de banco foi feita.
-- Fonte verbatim: supabase/migrations/20261126020000_stripe_billing_bootstrap.sql
-- Extraí integralmente public.get_subscription_benefits + public.book_with_subscription.
--
-- Ordem: QUARTA. NÃO cria public.is_valid_allowance_map: ele é criado em
-- 20261201000000_allowance_map_validator.sql. As tabelas usadas existem em
-- 20261202000000_subscription_tables_additive.sql e as colunas/funções de apoio
-- (grace_usage_days, campos financeiros de agendamentos, normalize_booking_contact,
-- enforce_appointment_financial_fields) vêm de
-- 20261202500000_booking_billing_dependencies.sql.
--
-- Sem DROP, sem DELETE, sem TRUNCATE, sem remoção de coluna, sem substituição
-- de política, sem CREATE OR REPLACE. Sem alterar agendamentos/autenticação.
-- search_path seguro p/ SECURITY DEFINER: pg_catalog, public, pg_temp.
BEGIN;

CREATE FUNCTION public.get_subscription_benefits(
  _professional_id UUID,
  _contact TEXT,
  _code TEXT
)
RETURNS TABLE(
  subscription_id UUID,
  plan_id UUID,
  plan_name TEXT,
  service_id UUID,
  service_name TEXT,
  quantity INT,
  used INT,
  remaining INT,
  current_period_end TIMESTAMPTZ,
  status TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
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

  -- Rate limit depois da normalização (evita variantes do mesmo contato).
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
           pl.id,
           pl.name,
           s.id,
           s.name,
           q.quantity,
           least(coalesce(u.used, 0), q.quantity)::INT,
           greatest(q.quantity - least(coalesce(u.used, 0), q.quantity), 0)::INT,
           sp.period_end,
           cs.status
    FROM public.customer_subscriptions cs
    JOIN public.planos pl
      ON pl.id = cs.plan_id
     AND pl.professional_id = cs.professional_id
    -- Fonte única: o snapshot do período contratado. A configuração atual de
    -- plano_servicos não pode conceder nem retirar benefícios de um ciclo.
    JOIN LATERAL (
      SELECT sp2.id, sp2.period_end, sp2.allowances, sp2.grace_usage_days
      FROM public.subscription_periods sp2
      WHERE sp2.subscription_id = cs.id
        AND sp2.status = 'open'
        AND now() >= sp2.period_start
        AND now() < sp2.period_end + make_interval(days => coalesce(sp2.grace_usage_days, 0))
        -- Em atraso, só ciclo JÁ PAGO (o período do novo ciclo pendente não
        -- concede benefícios antes da confirmação do pagamento).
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
    -- Sem filtro de is_active: o direito já foi vendido no snapshot. Desativar
    -- o serviço impede novas vendas, não apaga o benefício contratado (§8).
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(su.quantity), 0)::BIGINT AS used
      FROM public.subscription_usage su
      WHERE su.subscription_id = cs.id
        AND su.period_id = sp.id
        AND su.servico_id = q.servico_id::UUID
        AND su.status <> 'released'
    ) u ON TRUE
    WHERE cs.professional_id = _professional_id
      AND cs.client_id = v_client_id
      -- Ativo/trial usa normalmente; past_due só dentro da tolerância de
      -- pagamento (dias configuráveis por estabelecimento e congelados no
      -- contrato). Cancelado ou expirado nunca.
      AND (
        (cs.status IN ('active', 'trialing') AND cs.usage_allowed)
        OR (
          cs.status = 'past_due'
          AND now() < coalesce(cs.current_period_start, now())
                      + make_interval(days => coalesce(cs.contracted_payment_grace_days, 3))
        )
      )
      -- cancel_at é a data efetiva; canceled_at sem cancel_at é cancelamento imediato.
      AND CASE
            WHEN cs.cancel_at IS NOT NULL THEN now() < cs.cancel_at
            ELSE cs.canceled_at IS NULL
          END
      AND (cs.current_period_end IS NULL
           OR now() < cs.current_period_end + make_interval(days => coalesce(sp.grace_usage_days, 0)))
      AND q.quantity > 0
    ORDER BY pl.name, s.name;
END;
$$;

REVOKE ALL ON FUNCTION public.get_subscription_benefits(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_subscription_benefits(UUID, TEXT, TEXT) TO service_role;

CREATE FUNCTION public.book_with_subscription(
  _professional_id UUID,
  _subscription_id UUID,
  _contact TEXT,
  _code TEXT,
  _service_id UUID,
  _employee_id UUID,
  _starts_at TIMESTAMPTZ,
  _ends_at TIMESTAMPTZ,
  _client_name TEXT,
  _client_phone TEXT,
  _client_email TEXT,
  _notes TEXT
)
RETURNS TABLE(id UUID, access_code TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  contact_norm TEXT;
  code_norm TEXT;
  is_email BOOLEAN;
  v_client public.clientes%ROWTYPE;
  v_sub public.customer_subscriptions%ROWTYPE;
  v_plan public.planos%ROWTYPE;
  v_period public.subscription_periods%ROWTYPE;
  v_service public.servicos%ROWTYPE;
  v_pro_tz TEXT;
  v_local_start TIMESTAMP;
  v_local_end TIMESTAMP;
  v_has_employees BOOLEAN := FALSE;
  v_allowance INT;
  v_used BIGINT;
  v_appointment_id UUID;
  v_access_code TEXT;
BEGIN
  contact_norm := public.normalize_booking_contact(_contact);
  code_norm := nullif(regexp_replace(coalesce(_code, ''), '\D', '', 'g'), '');

  IF _professional_id IS NULL OR _subscription_id IS NULL OR _service_id IS NULL
     OR contact_norm = '' OR code_norm IS NULL OR length(code_norm) <> 6
     OR code_norm !~ '^[0-9]{6}$'
     OR coalesce(btrim(_client_name), '') = ''
     OR char_length(btrim(_client_name)) < 2 OR char_length(btrim(_client_name)) > 200
     OR _starts_at IS NULL OR _ends_at IS NULL OR _ends_at <= _starts_at
     OR _starts_at <= now() THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  IF _client_email IS NOT NULL AND btrim(_client_email) <> ''
     AND btrim(_client_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  IF _starts_at > now() + interval '120 days' THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  is_email := position('@' IN contact_norm) > 0;
  IF is_email THEN
    IF contact_norm !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF contact_norm !~ '^[0-9]{10,11}$' THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Rate limit somente depois da normalização do contato — e ANTES das
  -- advisory locks: a checagem toca public_contact_attempts (DELETE de
  -- expirados) e não deve segurar as travas da agenda nesse meio.
  IF NOT public.check_contact_rate_limit('__global__', 'sub_book', 400, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_contact_rate_limit(contact_norm, 'sub_book', 20, interval '15 minutes') THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_client
  FROM public.clientes c
  WHERE c.professional_id = _professional_id
    AND c.access_code = code_norm
    AND (
      (is_email AND public.normalize_booking_contact(c.email) = contact_norm)
      OR (NOT is_email AND public.normalize_booking_contact(c.phone) = contact_norm)
    )
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;
  -- O telefone do agendamento precisa ser o mesmo do cliente autenticado.
  IF public.normalize_booking_contact(_client_phone)
     <> public.normalize_booking_contact(v_client.phone) THEN
    RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
  END IF;
  -- E-mail opcional; se informado, deve ser o mesmo do cliente cadastrado.
  IF _client_email IS NOT NULL AND btrim(_client_email) <> '' THEN
    IF v_client.email IS NULL
       OR public.normalize_booking_contact(_client_email)
          IS DISTINCT FROM public.normalize_booking_contact(v_client.email) THEN
      RAISE EXCEPTION 'invalid_client' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT cs.* INTO v_sub
  FROM public.customer_subscriptions cs
  WHERE cs.id = _subscription_id
    AND cs.professional_id = _professional_id
    AND cs.client_id = v_client.id;
  IF NOT FOUND THEN
    -- 404: assinatura não existe (ou não pertence a este cliente/tenant).
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
  END IF;

  SELECT pl.* INTO v_plan
  FROM public.planos pl
  WHERE pl.id = v_sub.plan_id
    AND pl.professional_id = _professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
  END IF;

  -- Serializa consumo da assinatura e inserção na agenda desta transação.
  -- Adquirida só DEPOIS de validar titularidade (cliente + assinatura + plano):
  -- quem não é titular não deve segurar lock de terceiros. Sempre na mesma
  -- ordem (assinatura → agenda) em todos os caminhos: sem inversão, sem
  -- deadlock. Toda leitura de período/saldo e toda escrita ficam depois.
  PERFORM pg_advisory_xact_lock(hashtext('agendai:sub:' || _subscription_id::text)::BIGINT);
  PERFORM pg_advisory_xact_lock(hashtext('agendai:agenda:' || _professional_id::text)::BIGINT);

  IF NOT (
       (v_sub.status IN ('active', 'trialing') AND v_sub.usage_allowed)
       OR (
         v_sub.status = 'past_due'
         AND now() < coalesce(v_sub.current_period_start, now())
                     + make_interval(days => coalesce(v_sub.contracted_payment_grace_days, 3))
       )
     )
     OR (v_sub.cancel_at IS NOT NULL AND now() >= v_sub.cancel_at)
     OR (v_sub.cancel_at IS NULL AND v_sub.canceled_at IS NOT NULL)
     OR (v_sub.current_period_end IS NOT NULL
         AND now() >= v_sub.current_period_end
           + make_interval(days => coalesce(v_sub.contracted_grace_usage_days, 0))) THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;

  SELECT s.* INTO v_service
  FROM public.servicos s
  WHERE s.id = _service_id
    AND s.professional_id = _professional_id
    AND s.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;

  -- A duração é a do serviço; o cliente não escolhe um bloco menor/maior.
  IF _ends_at <> _starts_at + make_interval(mins => v_service.duration_minutes) THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;

  -- Se existir funcionário ativo habilitado para o serviço, ele é obrigatório:
  -- NULL não pode ser usado para escapar da agenda/bloqueios do funcionário.
  SELECT EXISTS (
    SELECT 1
    FROM public.funcionarios f
    JOIN public.servicos_funcionario sf ON sf.employee_id = f.id
    WHERE f.professional_id = _professional_id
      AND f.is_active
      AND sf.service_id = _service_id
  ) INTO v_has_employees;

  IF _employee_id IS NULL THEN
    IF v_has_employees THEN
      RAISE EXCEPTION 'invalid_employee' USING ERRCODE = '22023';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM public.funcionarios f
    JOIN public.servicos_funcionario sf ON sf.employee_id = f.id
    WHERE f.id = _employee_id
      AND f.professional_id = _professional_id
      AND f.is_active
      AND sf.service_id = _service_id
  ) THEN
    RAISE EXCEPTION 'invalid_employee' USING ERRCODE = '22023';
  END IF;

  -- Disponibilidade server-side: horário do negócio, bloqueios do negócio e,
  -- quando houver funcionário, a agenda/bloqueios específicos dele.
  SELECT coalesce(nullif(btrim(p.timezone), ''), 'America/Sao_Paulo')
  INTO v_pro_tz
  FROM public.profissionais p
  WHERE p.id = _professional_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = '22023';
  END IF;

  v_local_start := _starts_at AT TIME ZONE v_pro_tz;
  v_local_end := _ends_at AT TIME ZONE v_pro_tz;

  IF NOT EXISTS (
    SELECT 1 FROM public.horarios h
    WHERE h.professional_id = _professional_id
      AND h.weekday = EXTRACT(DOW FROM v_local_start)::INT
      AND h.start_time <= v_local_start::TIME
      AND h.end_time >= v_local_end::TIME
      AND v_local_start::DATE = v_local_end::DATE
  ) THEN
    RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bloqueios b
    WHERE b.professional_id = _professional_id
      AND _starts_at < b.ends_at
      AND _ends_at > b.starts_at
  ) THEN
    RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
  END IF;

  IF _employee_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.disponibilidade_funcionario d
      WHERE d.employee_id = _employee_id
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.disponibilidade_funcionario d
        WHERE d.employee_id = _employee_id
          AND d.weekday = EXTRACT(DOW FROM v_local_start)::INT
          AND d.start_time <= v_local_start::TIME
          AND d.end_time >= v_local_end::TIME
      ) THEN
        RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.bloqueios_funcionario bf
      WHERE bf.employee_id = _employee_id
        AND _starts_at < bf.ends_at
        AND _ends_at > bf.starts_at
    ) THEN
      RAISE EXCEPTION 'schedule_unavailable' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Período: usa exclusivamente o snapshot contratado. Se o webhook ainda não
  -- gravou, materializa a partir de contracted_allowances (capturado no
  -- checkout). Sem snapshot, falha seguro: não concede benefício por engano.
  SELECT sp.* INTO v_period
  FROM public.subscription_periods sp
  WHERE sp.subscription_id = v_sub.id
    AND sp.status = 'open'
    AND now() >= sp.period_start
    AND now() < sp.period_end + make_interval(days => coalesce(sp.grace_usage_days, 0))
    -- Em atraso, somente ciclo já pago (o ciclo pendente não é utilizável).
    AND (
      v_sub.status IN ('active', 'trialing')
      OR sp.period_end <= coalesce(v_sub.current_period_start, now())
    )
  ORDER BY sp.period_start DESC
  LIMIT 1;

  IF NOT FOUND THEN
    IF v_sub.status IN ('active', 'trialing')
       AND v_sub.contracted_allowances IS NOT NULL
       AND public.is_valid_allowance_map(v_sub.contracted_allowances)
       AND v_sub.current_period_start IS NOT NULL
       AND v_sub.current_period_end IS NOT NULL
       AND v_sub.current_period_end > v_sub.current_period_start THEN
      INSERT INTO public.subscription_periods (
        subscription_id, period_start, period_end, allowances, status
      )
      VALUES (
        v_sub.id,
        v_sub.current_period_start,
        v_sub.current_period_end,
        v_sub.contracted_allowances,
        'open'
      )
      ON CONFLICT (subscription_id, period_start) DO NOTHING;

      SELECT sp.* INTO v_period
      FROM public.subscription_periods sp
      WHERE sp.subscription_id = v_sub.id
        AND sp.period_start = v_sub.current_period_start
        AND sp.status = 'open'
      LIMIT 1;
    END IF;

    IF v_period.id IS NULL THEN
      RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NOT public.is_valid_allowance_map(v_period.allowances) THEN
    RAISE EXCEPTION 'subscription_unavailable' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_each_text(v_period.allowances) AS item(key, value)
    WHERE item.key = v_service.id::TEXT
  ) THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;

  v_allowance := (v_period.allowances ->> v_service.id::TEXT)::NUMERIC::INT;
  IF v_allowance <= 0 THEN
    RAISE EXCEPTION 'benefit_unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(sum(su.quantity), 0)::INT INTO v_used
  FROM public.subscription_usage su
  WHERE su.subscription_id = v_sub.id
    AND su.period_id = v_period.id
    AND su.servico_id = v_service.id
    -- Crédito liberado volta ao saldo; só reservado/consumido ocupa.
    AND su.status <> 'released';
  IF v_used >= v_allowance THEN
    RAISE EXCEPTION 'benefit_exhausted' USING ERRCODE = '22023';
  END IF;

  BEGIN
    -- Marca confiável para enforce_appointment_financial_fields (só esta
    -- função SECURITY DEFINER + service_role define agendai.subscription_booking).
    PERFORM set_config('agendai.subscription_booking', 'on', true);
    INSERT INTO public.agendamentos (
      professional_id, service_id, employee_id, starts_at, ends_at,
      client_name, client_phone, client_email, notes,
      service_snapshot_name, service_snapshot_price_cents, itens_snapshot,
      customer_subscription_id, billing_source, service_list_price_cents,
      covered_amount_cents, access_code
    )
    VALUES (
      _professional_id, _service_id, _employee_id, _starts_at, _ends_at,
      btrim(_client_name), _client_phone, nullif(btrim(coalesce(_client_email, '')), ''),
      nullif(btrim(coalesce(_notes, '')), ''),
      v_service.name, 0,
      jsonb_build_array(jsonb_build_object(
        'tipo', 'servico',
        'id', v_service.id,
        'nome', v_service.name,
        'preco_cents', 0,
        'preco_lista_cents', v_service.price_cents,
        'coberto_cents', v_service.price_cents,
        'beneficio_assinatura', TRUE
      )),
      v_sub.id, 'subscription', v_service.price_cents, v_service.price_cents, NULL
    )
    RETURNING id, access_code INTO v_appointment_id, v_access_code;
  EXCEPTION
    WHEN exclusion_violation THEN
      RAISE EXCEPTION 'slot_conflict' USING ERRCODE = '22023';
  END;

  INSERT INTO public.subscription_usage (
    subscription_id, period_id, servico_id, appointment_id, quantity
  )
  VALUES (v_sub.id, v_period.id, v_service.id, v_appointment_id, 1);

  RETURN QUERY SELECT v_appointment_id, v_access_code;
END;
$$;

REVOKE ALL ON FUNCTION public.book_with_subscription(
  UUID, UUID, TEXT, TEXT, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_with_subscription(
  UUID, UUID, TEXT, TEXT, UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT
) TO service_role;

COMMIT;
