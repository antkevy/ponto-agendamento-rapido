-- Corrige 42501 "permission denied for table profissionais" ao carregar
-- planos e benefícios no app. As políticas de RLS de planos, plano_servicos,
-- depoimentos, faq, galeria, assinaturas e Stripe comparam
-- profissionais.user_id com auth.uid(), mas o papel authenticated só tinha
-- SELECT nas colunas do perfil público (id, slug, business_name...), não em
-- user_id. Concede apenas essa coluna: a RLS continua restringindo as linhas
-- (dono da conta ou perfil público com slug).
BEGIN;

GRANT SELECT (user_id) ON public.profissionais TO authenticated;

COMMIT;
