-- Corrige a tela "Equipe e permissões" ("Não foi possível carregar a equipe").
-- auth.users.email é varchar(255), mas list_team_members declara a coluna de
-- retorno como TEXT. O Postgres valida os tipos só na execução e devolve
-- 42804 "Returned type character varying(255) does not match expected type text
-- in column 2". O cast explícito resolve. A regra de acesso continua igual:
-- só admin do próprio negócio lista membros.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_team_members()
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  role TEXT,
  mfa_enabled BOOLEAN,
  password_changed_at TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF public.current_user_role() <> 'admin' THEN
    RAISE EXCEPTION 'Permissão negada: apenas administradores podem listar usuários.';
  END IF;

  RETURN QUERY
  SELECT s.user_id, u.email::text, s.role, s.mfa_enabled, s.password_changed_at
  FROM public.user_security s
  JOIN auth.users u ON u.id = s.user_id
  WHERE EXISTS (
    SELECT 1 FROM public.team_members mine
    JOIN public.team_members other
      ON other.professional_id = mine.professional_id
    WHERE mine.user_id = auth.uid() AND other.user_id = s.user_id
  )
  ORDER BY u.email;
END;
$$;

REVOKE ALL ON FUNCTION public.list_team_members() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_team_members() TO authenticated;

COMMIT;
