-- Zodyn — Essencial R$ 27,90 com funcionários ilimitados (decisão 2026-12-25).
-- Único recurso exclusivo do Profissional: lembrete automático (push).
-- O servidor também sincroniza saas_plans a partir de SAAS_PLANS
-- (ensurePlans); esta migração registra a mudança e remove o trigger
-- de limite de funcionários, que não existe mais.
BEGIN;

UPDATE public.saas_plans
SET description = 'Agendamento online, página pública e equipe ilimitada para o seu negócio.',
    monthly_price_cents = 2790,
    features = '{"max_employees": null, "items": ["Funcionários ilimitados", "Agendamento online 24h", "Página pública do seu negócio", "Serviços, horários e bloqueios", "Planos e produtos para vender", "Faturamento e relatórios"]}'::jsonb
WHERE slug = 'essencial';

UPDATE public.saas_plans
SET description = 'Tudo do Essencial, com lembrete automático pro cliente.',
    features = '{"max_employees": null, "items": ["Tudo do plano Essencial", "Confirmação automática no celular do cliente", "Lembrete automático antes do horário"]}'::jsonb
WHERE slug = 'profissional';

DROP TRIGGER IF EXISTS saas_employee_limit ON public.funcionarios;
DROP FUNCTION IF EXISTS public.saas_employee_limit();

COMMIT;
