import { useQuery } from "@tanstack/react-query";
import { fetchSaasStatus } from "@/lib/saas-api";
import { useAuth } from "./use-auth";
import { useMyProfessional } from "./use-my-professional";

/** Plano do Agendaí do estabelecimento logado (trial, acesso, limites). */
export function useSaasStatus() {
  const { user } = useAuth();
  const { data: pro } = useMyProfessional();
  return useQuery({
    queryKey: ["saas-status", user?.id, pro?.id],
    enabled: !!user && !!pro,
    staleTime: 60 * 1000,
    retry: false,
    queryFn: fetchSaasStatus,
  });
}
