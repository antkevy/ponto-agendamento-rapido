-- Cashback: dono ativa, % geral ou por serviço. Crédito ao concluir
-- atendimento / pagar pedido; débito ao usar em agendamento/pedido.
-- Idempotente; código tolera schema ausente (cashback desligado).

ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS cashback_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cashback_percent numeric(5,2) NOT NULL DEFAULT 0;
ALTER TABLE public.servicos
  ADD COLUMN IF NOT EXISTS cashback_percent numeric(5,2);
ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS cashback_used_cents integer NOT NULL DEFAULT 0;
ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS cashback_used_cents integer NOT NULL DEFAULT 0;

GRANT SELECT (cashback_enabled, cashback_percent)
  ON public.profissionais TO anon, authenticated;
GRANT SELECT (cashback_percent) ON public.servicos TO anon, authenticated;

CREATE TABLE IF NOT EXISTS public.cashback_movimentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  cliente_telefone text NOT NULL,
  cliente_nome text,
  tipo text NOT NULL CHECK (tipo IN ('credito','debito')),
  valor_cents integer NOT NULL CHECK (valor_cents > 0),
  agendamento_id uuid REFERENCES public.agendamentos(id) ON DELETE SET NULL,
  pedido_id uuid REFERENCES public.pedidos(id) ON DELETE SET NULL,
  descricao text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cashback_credito_agendamento_uidx
  ON public.cashback_movimentos (agendamento_id) WHERE tipo='credito' AND agendamento_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cashback_debito_agendamento_uidx
  ON public.cashback_movimentos (agendamento_id) WHERE tipo='debito' AND agendamento_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cashback_credito_pedido_uidx
  ON public.cashback_movimentos (pedido_id) WHERE tipo='credito' AND pedido_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cashback_debito_pedido_uidx
  ON public.cashback_movimentos (pedido_id) WHERE tipo='debito' AND pedido_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cashback_saldo_idx
  ON public.cashback_movimentos (professional_id, cliente_telefone);

ALTER TABLE public.cashback_movimentos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cashback_owner_select ON public.cashback_movimentos;
CREATE POLICY cashback_owner_select ON public.cashback_movimentos
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = cashback_movimentos.professional_id AND p.user_id = auth.uid()));
REVOKE ALL ON TABLE public.cashback_movimentos FROM anon, authenticated;
GRANT SELECT ON TABLE public.cashback_movimentos TO authenticated;
GRANT ALL ON TABLE public.cashback_movimentos TO service_role;

CREATE OR REPLACE FUNCTION public.cashback_saldo(p_professional uuid, p_telefone text)
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(CASE WHEN tipo='credito' THEN valor_cents ELSE -valor_cents END),0)::integer
  FROM public.cashback_movimentos
  WHERE professional_id = p_professional
    AND cliente_telefone = regexp_replace(p_telefone, '\D', '', 'g');
$$;

-- Crédito ao concluir atendimento (% do serviço vence o geral).
CREATE OR REPLACE FUNCTION public.cashback_credito_agendamento()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_enabled boolean; v_percent numeric; v_credit integer;
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS DISTINCT FROM 'completed') THEN
    SELECT cashback_enabled, cashback_percent INTO v_enabled, v_percent
      FROM public.profissionais WHERE id = NEW.professional_id;
    IF v_enabled THEN
      SELECT COALESCE(s.cashback_percent, v_percent) INTO v_percent
        FROM public.servicos s WHERE s.id = NEW.service_id;
      v_credit := floor(GREATEST(COALESCE(NEW.service_snapshot_price_cents,0)
        - COALESCE(NEW.cashback_used_cents,0),0) * COALESCE(v_percent,0) / 100);
      IF v_credit > 0 THEN
        INSERT INTO public.cashback_movimentos
          (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, agendamento_id, descricao)
        VALUES (NEW.professional_id, regexp_replace(NEW.client_phone,'\D','','g'),
          NEW.client_name, 'credito', v_credit, NEW.id, 'Cashback do atendimento')
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cashback_credito_agendamento_trg ON public.agendamentos;
CREATE TRIGGER cashback_credito_agendamento_trg
  AFTER UPDATE OF status ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_credito_agendamento();

-- Débito ao criar agendamento usando saldo (valida saldo no banco).
CREATE OR REPLACE FUNCTION public.cashback_debito_agendamento()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.cashback_used_cents,0) > 0 THEN
    IF public.cashback_saldo(NEW.professional_id, NEW.client_phone) < NEW.cashback_used_cents THEN
      RAISE EXCEPTION 'Saldo de cashback insuficiente';
    END IF;
    INSERT INTO public.cashback_movimentos
      (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, agendamento_id, descricao)
    VALUES (NEW.professional_id, regexp_replace(NEW.client_phone,'\D','','g'),
      NEW.client_name, 'debito', NEW.cashback_used_cents, NEW.id, 'Cashback usado no agendamento')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cashback_debito_agendamento_trg ON public.agendamentos;
CREATE TRIGGER cashback_debito_agendamento_trg
  AFTER INSERT ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_debito_agendamento();

-- Pedido pago: debita uso e credita % geral sobre o total pago.
CREATE OR REPLACE FUNCTION public.cashback_pedido_pago()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_enabled boolean; v_percent numeric; v_credit integer;
BEGIN
  IF NEW.payment_status = 'paid' AND (OLD.payment_status IS DISTINCT FROM 'paid') THEN
    IF COALESCE(NEW.cashback_used_cents,0) > 0 THEN
      INSERT INTO public.cashback_movimentos
        (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, pedido_id, descricao)
      VALUES (NEW.professional_id, regexp_replace(NEW.client_phone,'\D','','g'),
        NEW.client_name, 'debito', NEW.cashback_used_cents, NEW.id, 'Cashback usado no pedido')
      ON CONFLICT DO NOTHING;
    END IF;
    SELECT cashback_enabled, cashback_percent INTO v_enabled, v_percent
      FROM public.profissionais WHERE id = NEW.professional_id;
    IF v_enabled AND COALESCE(v_percent,0) > 0 THEN
      v_credit := floor(COALESCE(NEW.total_cents,0) * v_percent / 100);
      IF v_credit > 0 THEN
        INSERT INTO public.cashback_movimentos
          (professional_id, cliente_telefone, cliente_nome, tipo, valor_cents, pedido_id, descricao)
        VALUES (NEW.professional_id, regexp_replace(NEW.client_phone,'\D','','g'),
          NEW.client_name, 'credito', v_credit, NEW.id, 'Cashback do pedido')
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cashback_pedido_pago_trg ON public.pedidos;
CREATE TRIGGER cashback_pedido_pago_trg
  AFTER UPDATE OF payment_status ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.cashback_pedido_pago();
