-- Agendaí — Web Push: confirmação + lembrete 1h antes pro cliente.
-- Idempotente: pode rodar mais de uma vez. O código publicado tolera o
-- schema ausente (oferta some da página pública, agendamento intacto),
-- então pode publicar antes de aplicar; aplique logo em seguida.
--
-- Recurso do plano Profissional; o período grátis libera como
-- demonstração (gate em src/lib/push.ts, aplicado no servidor).
-- Secrets do Worker (Lovable): VAPID_PRIVATE_KEY e PUSH_CRON_SECRET.
-- Lembrete pontual: cron externo (ex.: cron-job.org) chamando
-- POST /api/push/reminders/run a cada 10 min com o header
-- x-push-cron-secret. Sem cron, há disparo oportunista best-effort.

BEGIN;

-- 1) Interruptor do dono (Configurações > Mensagens). Padrão ligado.
ALTER TABLE public.profissionais
  ADD COLUMN IF NOT EXISTS push_reminders_enabled boolean NOT NULL DEFAULT true;

-- 2) Subscriptions do navegador do cliente, amarradas ao agendamento.
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid NOT NULL REFERENCES public.profissionais(id) ON DELETE CASCADE,
  agendamento_id uuid REFERENCES public.agendamentos(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_uidx
  ON public.push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS push_subscriptions_agendamento_idx
  ON public.push_subscriptions (agendamento_id)
  WHERE reminder_sent_at IS NULL;
CREATE INDEX IF NOT EXISTS push_subscriptions_professional_idx
  ON public.push_subscriptions (professional_id);

-- 3) RLS fechada: escrita só via servidor (service_role). O dono pode
-- ler e apagar as subscriptions do próprio estabelecimento; anon nada.
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_owner_select ON public.push_subscriptions;
CREATE POLICY push_subscriptions_owner_select
  ON public.push_subscriptions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profissionais p
      WHERE p.id = push_subscriptions.professional_id
        AND p.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS push_subscriptions_owner_delete ON public.push_subscriptions;
CREATE POLICY push_subscriptions_owner_delete
  ON public.push_subscriptions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profissionais p
      WHERE p.id = push_subscriptions.professional_id
        AND p.user_id = auth.uid()
    )
  );

REVOKE ALL ON TABLE public.push_subscriptions FROM anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.push_subscriptions TO authenticated;
GRANT ALL ON TABLE public.push_subscriptions TO service_role;

-- 4) Feature na lista do plano Profissional (idempotente).
UPDATE public.saas_plans
SET features = jsonb_set(
      COALESCE(features, '{"items": []}'::jsonb),
      '{items}',
      COALESCE(features -> 'items', '[]'::jsonb)
        || '"Lembrete automático pro cliente"'::jsonb
    )
WHERE slug = 'profissional'
  AND NOT (COALESCE(features -> 'items', '[]'::jsonb)
           @> '"Lembrete automático pro cliente"'::jsonb);

COMMIT;
