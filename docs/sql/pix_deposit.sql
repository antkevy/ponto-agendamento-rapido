-- Sinal via Pix no agendamento.
--
-- Aplique no Supabase (Dashboard -> SQL Editor) quando autorizado. O código do
-- app tolera o schema ausente: sem estas colunas o sinal simplesmente não é
-- oferecido (o recurso aparece como "ainda não instalado" nas Configurações).
--
-- Idempotente: pode rodar mais de uma vez.

ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS deposit_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deposit_type text NOT NULL DEFAULT 'percent',
  ADD COLUMN IF NOT EXISTS deposit_value integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS deposit_cancel_hours integer NOT NULL DEFAULT 24;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_deposit_type_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_deposit_type_check
      CHECK (deposit_type IN ('fixed', 'percent', 'full'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_deposit_value_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_deposit_value_check
      CHECK (deposit_value >= 0 AND deposit_value <= 10000000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profissionais'::regclass
      AND conname = 'profissionais_deposit_cancel_hours_check'
  ) THEN
    ALTER TABLE public.profissionais
      ADD CONSTRAINT profissionais_deposit_cancel_hours_check
      CHECK (deposit_cancel_hours BETWEEN 0 AND 720);
  END IF;
END
$$;

-- A página pública (/p/:slug) precisa ler a configuração do sinal para
-- mostrá-lo antes do agendamento. O grant por coluna é aditivo ao existente.
GRANT SELECT (
  deposit_enabled,
  deposit_type,
  deposit_value,
  deposit_cancel_hours
) ON public.profissionais TO anon;
