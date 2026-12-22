-- Agendaí — Admin da plataforma (Fase 1, somente leitura)
-- Idempotente. RLS fechada: nenhum acesso direto de cliente;
-- leitura só via servidor (service role) após conferir platform_admins.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS public.platform_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL,
  action TEXT NOT NULL,
  professional_id UUID,
  details JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_audit_log ENABLE ROW LEVEL SECURITY;

-- Sem policies: anon/authenticated não leem nem escrevem direto.
-- (service_role ignora RLS e é o único caminho, no servidor.)

-- Seed inicial decidido pelo Antony em 2026-12-21: conta atual do painel
-- + conta pessoal. Remover a conta de teste antes de vender a terceiros:
--   DELETE FROM public.platform_admins WHERE email = 'teste1@gmail.com';
-- Se um e-mail ainda não existir em auth.users, aquela linha não entra.
INSERT INTO public.platform_admins (user_id, email, created_by)
SELECT id, email, 'seed-2026-12-21'
FROM auth.users
WHERE lower(email) IN ('teste1@gmail.com', 'anthonykevy@gmail.com')
ON CONFLICT (user_id) DO NOTHING;

COMMIT;
