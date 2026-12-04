-- =====================================================================
-- Agendaí — proteção EFETIVA dos campos financeiros de agendamentos.
-- Correção da auditoria §2.3 (segunda revisão). Migração aditiva/corretiva.
-- =====================================================================
--
-- O trigger trg_enforce_appointment_financial_fields (PR #1) confiava apenas
-- na variável transacional agendai.subscription_booking. Qualquer sessão pode
-- definir um GUC custom com set_config(...), então a variável sozinha NÃO é
-- autorização. Duas camadas independentes são adicionadas aqui:
--
--   1) PRIVILÉGIOS: anon/authenticated perdem INSERT/UPDATE nas colunas
--      billing_source, covered_amount_cents, service_list_price_cents e
--      customer_subscription_id. Sem privilégio de coluna, o UPDATE falha no
--      controle de acesso do PostgreSQL antes do trigger, mesmo com o GUC
--      falsificado. O caminho confiável (book_with_subscription) é
--      SECURITY DEFINER e executa como dono da tabela: não é afetado.
--
--   2) TRIGGER: o marcador só é aceito quando o usuário corrente JÁ tem os
--      privilégios do dono da tabela (pg_has_role). Falsificar o GUC como
--      authenticated/anon deixa de ter qualquer efeito.
--
-- Atualizações não financeiras (reagendar, cancelar, editar) continuam normais.

BEGIN;

-- =====================================================================
-- 1. PRIVILÉGIOS DE COLUNA
-- =====================================================================
-- Os grants do schema são por coluna (verificado no banco real), então a
-- revogação é efetiva e não quebra as demais colunas.

REVOKE INSERT (billing_source, covered_amount_cents, service_list_price_cents, customer_subscription_id)
  ON public.agendamentos FROM anon, authenticated;
REVOKE UPDATE (billing_source, covered_amount_cents, service_list_price_cents, customer_subscription_id)
  ON public.agendamentos FROM anon, authenticated;

-- Em bancos onde o grant for de TABELA inteira, a revogação por coluna não
-- teria efeito. Nesse caso, remove o privilégio amplo e devolve apenas as
-- colunas não financeiras (preserva os fluxos existentes).
DO $$
DECLARE
  v_priv TEXT;
BEGIN
  FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE'] LOOP
    IF has_table_privilege('authenticated', 'public.agendamentos', v_priv)
       OR has_table_privilege('anon', 'public.agendamentos', v_priv) THEN
      EXECUTE format('REVOKE %s ON public.agendamentos FROM anon, authenticated', v_priv);
      EXECUTE format(
        'GRANT %s (%s) ON public.agendamentos TO anon, authenticated',
        v_priv,
        (SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum)
         FROM pg_attribute
         WHERE attrelid = 'public.agendamentos'::regclass AND attnum > 0 AND NOT attisdropped
           AND attname NOT IN ('billing_source', 'covered_amount_cents',
                               'service_list_price_cents', 'customer_subscription_id'))
      );
    END IF;
  END LOOP;
END $$;

-- =====================================================================
-- 2. TRIGGER COM GUARDA DE PRIVILÉGIO
-- =====================================================================

CREATE OR REPLACE FUNCTION public.enforce_appointment_financial_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Caminho confiável: marcador transacional E privilégios de dono da tabela.
  -- Um GUC custom é definível por qualquer sessão; por isso ele nunca decide
  -- sozinho. book_with_subscription roda como dono (SECURITY DEFINER).
  IF current_setting('agendai.subscription_booking', true) = 'on'
     AND pg_has_role(
       (SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.agendamentos'::regclass),
       'USAGE'
     ) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.billing_source IS DISTINCT FROM OLD.billing_source THEN
      RAISE EXCEPTION 'billing_source é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    IF coalesce(NEW.covered_amount_cents, 0) <> coalesce(OLD.covered_amount_cents, 0) THEN
      RAISE EXCEPTION 'covered_amount_cents é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.service_list_price_cents IS DISTINCT FROM OLD.service_list_price_cents THEN
      RAISE EXCEPTION 'service_list_price_cents é imutável fora de book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    -- Só o desmembramento (valor → NULL, FK ON DELETE SET NULL) é aceito.
    IF NEW.customer_subscription_id IS DISTINCT FROM OLD.customer_subscription_id
       AND NOT (OLD.customer_subscription_id IS NOT NULL
                AND NEW.customer_subscription_id IS NULL) THEN
      RAISE EXCEPTION 'customer_subscription_id só pode ser alterado por book_with_subscription.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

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
  IF coalesce(NEW.service_snapshot_price_cents, 0) < 0 THEN
    RAISE EXCEPTION 'service_snapshot_price_cents não pode ser negativo.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_appointment_financial_fields()
  FROM PUBLIC, anon, authenticated;

COMMIT;
