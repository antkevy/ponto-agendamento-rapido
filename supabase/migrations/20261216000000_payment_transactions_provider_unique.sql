-- O PostgREST envia ON CONFLICT (provider, provider_payment_id) nos inserts
-- idempotentes do webhook, mas o Postgres não infere índice parcial sem o
-- predicado no ON CONFLICT (42P10). Como NULLs são distintos em índices únicos,
-- o predicado WHERE provider_payment_id IS NOT NULL era redundante: recriar sem
-- ele mantém a mesma garantia e torna o conflito inferível.
BEGIN;

DROP INDEX IF EXISTS public.uq_payment_transactions_provider_payment;

CREATE UNIQUE INDEX uq_payment_transactions_provider_payment
  ON public.payment_transactions (provider, provider_payment_id);

COMMIT;
