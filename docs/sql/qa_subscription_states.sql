-- Cenários de borda para testar benefícios de assinatura (ambiente de teste).
--
-- Pré-requisito: uma assinatura real criada pelo checkout de teste (Stripe sandbox).
-- Rode no SQL Editor do Supabase. Use SOMENTE dados/assinaturas de teste e
-- desfaça cada alteração ao final (o Stripe pode regravar o estado no próximo
-- webhook de renovação).
--
-- 0) Descubra o id da assinatura:
--   select cs.id, cs.status, cs.usage_allowed, cs.current_period_end,
--          c.name, c.phone, c.access_code
--   from public.customer_subscriptions cs
--   join public.clientes c on c.id = cs.client_id
--   order by cs.created_at desc
--   limit 5;

-- 1) Assinatura atrasada (past_due): o benefício deve ficar BLOQUEADO.
update public.customer_subscriptions
set status = 'past_due', usage_allowed = false
where id = '<SUBSCRIPTION_ID>';

-- Desfazer:
-- update public.customer_subscriptions
-- set status = 'active', usage_allowed = true
-- where id = '<SUBSCRIPTION_ID>';

-- 2) Período vencido: benefício bloqueado (a carência configurada pode valer).
update public.customer_subscriptions
set current_period_end = now() - interval '1 day'
where id = '<SUBSCRIPTION_ID>';

-- Desfazer (volta ao fim do último período registrado):
-- update public.customer_subscriptions
-- set current_period_end = (
--   select period_end from public.subscription_periods
--   where subscription_id = '<SUBSCRIPTION_ID>'
--   order by period_end desc limit 1
-- )
-- where id = '<SUBSCRIPTION_ID>';

-- 3) Cancelamento agendado: benefício deve respeitar cancel_at/canceled_at.
update public.customer_subscriptions
set cancel_at = now()
where id = '<SUBSCRIPTION_ID>';

-- Desfazer:
-- update public.customer_subscriptions set cancel_at = null where id = '<SUBSCRIPTION_ID>';

-- 4) Assinatura cancelada:
update public.customer_subscriptions
set status = 'canceled', canceled_at = now(), usage_allowed = false
where id = '<SUBSCRIPTION_ID>';

-- Desfazer:
-- update public.customer_subscriptions
-- set status = 'active', canceled_at = null, usage_allowed = true
-- where id = '<SUBSCRIPTION_ID>';

-- 5) Conferir o estado gravado depois de cada passo:
--   select id, status, usage_allowed, current_period_end, cancel_at, canceled_at
--   from public.customer_subscriptions
--   where id = '<SUBSCRIPTION_ID>';

-- Esperado no app (página pública -> "Já é assinante?"):
--   ativa .......... benefícios listados
--   past_due ....... nenhum benefício (ou bloqueado)
--   período vencido  nenhum benefício
--   cancelada ...... nenhum benefício
-- Anote o resultado real de cada cenário no docs/TESTE_MANUAL.md.
