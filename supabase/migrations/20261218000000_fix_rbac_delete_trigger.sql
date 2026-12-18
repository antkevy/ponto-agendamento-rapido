-- Correção: require_admin_role() é trigger BEFORE DELETE, mas retornava NEW.
-- Em DELETE, NEW é NULL e retornar NULL em BEFORE DELETE cancela a exclusão
-- silenciosamente (sem erro): nenhum DELETE nas tabelas do catálogo
-- (servicos, planos, produtos, funcionarios, horarios, bloqueios,
-- servicos_funcionario, disponibilidade_funcionario, bloqueios_funcionario,
-- plano_servicos) persistia, embora a UI mostrasse "Removido".
-- O retorno correto em BEFORE DELETE é OLD.
CREATE OR REPLACE FUNCTION public.require_admin_role()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF public.current_user_role() <> 'admin' THEN
    RAISE EXCEPTION 'Permissão negada: apenas administradores podem executar esta ação.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.require_admin_role() FROM anon, authenticated, PUBLIC;
