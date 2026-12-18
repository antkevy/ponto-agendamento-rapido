import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { useAuth } from "@/hooks/use-auth";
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

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/entrar" });
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="skeleton h-6 w-40" />
      </div>
    );
  }

  return <OnboardingWizard />;
}
