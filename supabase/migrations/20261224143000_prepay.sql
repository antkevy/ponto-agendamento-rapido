-- Pagamento antecipado do total (opcional por estabelecimento, nasce desligado).
ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS prepay_enabled boolean NOT NULL DEFAULT false;
GRANT SELECT (prepay_enabled) ON public.profissionais TO anon, authenticated;
