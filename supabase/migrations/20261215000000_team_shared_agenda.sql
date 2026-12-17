-- Funcionário com login passa a enxergar a mesma agenda do estabelecimento.
-- O vínculo é public.team_members (professional_id, user_id). As policies da
-- agenda usam is_owner_of_professional, então basta estender a função;
-- get_my_professional resolve o estabelecimento do membro da equipe.
BEGIN;

CREATE OR REPLACE FUNCTION public.is_owner_of_professional(_professional_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profissionais p
    WHERE p.id = _professional_id
      AND (
        p.user_id = auth.uid()
        OR EXISTS (
          SELECT 1 FROM public.team_members tm
          WHERE tm.professional_id = p.id AND tm.user_id = auth.uid()
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_my_professional()
RETURNS SETOF public.profissionais
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT * FROM public.profissionais p
  WHERE (
      p.user_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.team_members tm
        WHERE tm.professional_id = p.id AND tm.user_id = auth.uid()
      )
    )
    AND public.session_is_compliant()
  ORDER BY (p.user_id = auth.uid()) DESC
  LIMIT 1;
$function$;

COMMIT;
