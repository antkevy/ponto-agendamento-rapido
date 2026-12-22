import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { useAuth } from "@/hooks/use-auth";
import { useQuery } from "@tanstack/react-query";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { fetchIsPlatformAdmin } from "@/lib/platform-admin-api";
import { privatePageMetadata } from "@/lib/page-metadata";

export const Route = createFileRoute("/onboarding")({
  head: () =>
    privatePageMetadata(
      "Configuração guiada — Agendaí",
      "Configure seu negócio em poucos passos: identidade, contato, serviços, produtos e horários.",
    ),
  component: Page,
});

function Page() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const { data: pro, isLoading: proLoading } = useMyProfessional();
  // Admin da plataforma sem negócio não configura negócio: vai ao /admin.
  // Com negócio, o onboarding abre normalmente. Erro = comportamento atual.
  const { data: isPlatformAdmin, isPending: adminCheckPending } = useQuery({
    queryKey: ["is-platform-admin", user?.id],
    queryFn: fetchIsPlatformAdmin,
    enabled: !!user && !proLoading && !pro,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/entrar" });
  }, [loading, user, router]);

  useEffect(() => {
    if (!proLoading && !pro && isPlatformAdmin) {
      router.navigate({ to: "/admin" });
    }
  }, [proLoading, pro, isPlatformAdmin, router]);

  if (loading || !user || proLoading || (!pro && adminCheckPending)) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="skeleton h-6 w-40" />
      </div>
    );
  }

  return <OnboardingWizard />;
}
