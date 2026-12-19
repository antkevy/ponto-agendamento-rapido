import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { FuncionariosTab } from "@/components/equipe-tab";
import { ListSkeleton } from "@/components/catalogo-shared";

/*
 * Equipe é quem atende: funcionários e, por funcionário, dados, serviços
 * vinculados, horários e bloqueios próprios. Antes era uma aba escondida
 * dentro de Serviços; agora tem tela e URL próprias.
 */
export const Route = createFileRoute("/app/equipe")({
  head: () =>
    privatePageMetadata(
      "Equipe — Agendaí",
      "Funcionários, serviços vinculados, horários e bloqueios da equipe no Agendaí.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();

  return (
    <AppShell
      title="Equipe"
      description="Quem atende: funcionários, serviços, horários e bloqueios de cada um."
    >
      {isLoading ? (
        <ListSkeleton label="Carregando equipe" />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="space-y-4">
          <FuncionariosTab pro={pro} readOnly={!canEdit} />
        </div>
      )}
    </AppShell>
  );
}
