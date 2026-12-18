import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./use-auth";

export type UserRole = "admin" | "editor" | "user";

/**
 * Lê a role do usuário em `user_security` (definida pela migração
 * security_core). Falha fechada: sem registro ou em caso de erro, o usuário
 * fica como "user" (somente leitura) — nunca recebe poderes por padrão.
 * Via React Query: cache compartilhado entre abas/componentes em vez de uma
 * consulta nova a cada montagem.
 */
export function useUserRole() {
  const { user } = useAuth();
  const userId = user?.id;

  const { data: role = "user", isPending } = useQuery({
    queryKey: ["user-role", userId],
    enabled: !!userId,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<UserRole> => {
      const { data, error } = await supabase
        .from("user_security")
        .select("role")
        .eq("user_id", userId!)
        .maybeSingle();
      if (error || !data?.role) return "user";
      return data.role as UserRole;
    },
  });

  return {
    role,
    loading: !!userId && isPending,
    isAdmin: role === "admin",
    canEdit: role === "admin" || role === "editor",
  };
}

export const ROLE_LABEL: Record<UserRole, string> = {
  admin: "Administrador",
  editor: "Editor",
  user: "Usuário",
};
