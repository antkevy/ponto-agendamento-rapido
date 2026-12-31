-- Correção: "permission denied for function tenant_id_from_row" ao
-- editar catálogo (produto/serviço/equipe/etc.) pelo painel.
--
-- Causa: enforce_tenant_catalog_rbac() é SECURITY INVOKER de propósito
-- (é o current_user que distingue escrita direta de service_role/SQL),
-- então a chamada interna a tenant_id_from_row(jsonb) roda como
-- authenticated. A migration 20261228000000 revogou EXECUTE dessa
-- função também de authenticated — diferente dos helpers irmãos
-- tenant_role/can_write_tenant_data, que mantiveram o grant. Resultado:
-- toda escrita direta autenticada nas tabelas do trigger falhava.
--
-- Correção mínima: conceder EXECUTE só a authenticated (anon/PUBLIC
-- continuam sem). A função é SECURITY DEFINER com search_path fixo e
-- só devolve o professional_id da linha (ou o dono do
-- funcionário/serviço/plano pelo id) — ids já visíveis na página
-- pública; nenhum dado de terceiro além desse vínculo é exposto.
-- service_role já tem acesso total e não precisa de grant.
--
-- Idempotente: pode rodar mais de uma vez.

REVOKE ALL ON FUNCTION public.tenant_id_from_row(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tenant_id_from_row(jsonb) TO authenticated;
