-- =====================================================================
-- Agendaí — validador de snapshot de benefícios (aditivo).
-- NÃO EXECUTADO. Nenhuma alteração de banco foi feita.
-- =====================================================================
--
-- Escopo desta migração: SOMENTE
--   * CREATE FUNCTION public.is_valid_allowance_map(JSONB)
--   * REVOKE de PUBLIC, anon e authenticated
--   * GRANT EXECUTE para service_role
--
-- Ordem: esta migração é a PRIMEIRA da sequência de assinaturas, porque as
-- tabelas (20261202000000) usam a função em constraints CHECK.
--
-- Regras: sem DROP, sem DELETE, sem TRUNCATE, sem CREATE OR REPLACE,
-- sem ALTER DEFAULT PRIVILEGES, sem GRANT ALL, sem tocar em auth,
-- sem alterar tabelas/políticas/funções/triggers existentes.
--
-- Validação: só objeto JSON; chaves UUID; valores numéricos inteiros entre
-- 1 e 2147483647 (INT). Recusa NULL, escalar, array, string, boolean,
-- chave inválida, NaN/Infinity, fração, negativo, overflow e objeto vazio?
-- Não: `{}` é um mapa válido (nenhum benefício), mas quem consome decide.
-- O CASE evita depender da ordem de avaliação de AND.
-- =====================================================================

BEGIN;

CREATE FUNCTION public.is_valid_allowance_map(_value JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN _value IS NULL THEN FALSE
    WHEN jsonb_typeof(_value) <> 'object' THEN FALSE
    ELSE NOT EXISTS (
      SELECT 1
      FROM jsonb_each(_value) AS item(key, value)
      WHERE NOT (
        item.key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND jsonb_typeof(item.value) = 'number'
        AND (
          CASE
            WHEN jsonb_typeof(item.value) = 'number'
                 AND pg_input_is_valid(item.value::text, 'numeric')
            THEN item.value::NUMERIC
          END
        ) >= 1
        AND (
          CASE
            WHEN jsonb_typeof(item.value) = 'number'
                 AND pg_input_is_valid(item.value::text, 'numeric')
            THEN item.value::NUMERIC
          END
        ) <= 2147483647
        AND (
          CASE
            WHEN jsonb_typeof(item.value) = 'number'
                 AND pg_input_is_valid(item.value::text, 'numeric')
            THEN item.value::NUMERIC
          END
        ) = trunc(
          CASE
            WHEN jsonb_typeof(item.value) = 'number'
                 AND pg_input_is_valid(item.value::text, 'numeric')
            THEN item.value::NUMERIC
          END
        )
      )
    )
  END;
$$;

COMMENT ON FUNCTION public.is_valid_allowance_map(JSONB) IS
  'Valida o snapshot {servico_uuid: quantidade}: objeto JSON com chaves UUID e inteiros entre 1 e 2147483647.';

-- CREATE FUNCTION concede EXECUTE a PUBLIC por padrão. Removemos.
REVOKE ALL ON FUNCTION public.is_valid_allowance_map(JSONB) FROM PUBLIC, anon, authenticated;

-- Mínimo necessário: o Worker (service_role) valida antes de gravar, e as
-- constraints CHECK das tabelas de assinatura são avaliadas nesse contexto.
GRANT EXECUTE ON FUNCTION public.is_valid_allowance_map(JSONB) TO service_role;

COMMIT;
