import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { Crown } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { FuncionariosTab } from "@/components/equipe-tab";
import { ListSkeleton } from "@/components/catalogo-shared";

/*
 * Equipe é quem atende seus clientes: cards com avatar, nome, papel e
 * serviços de cada pessoa, horários próprios por pessoa e "Adicionar
 * pessoa" (tudo dentro de FuncionariosTab). Horário da loja fica só em
 * Horários — aqui não se repete.
 */
export const Route = createFileRoute("/app/equipe")({
  head: () =>
    privatePageMetadata(
      "Equipe — Zodyn",
      "Funcionários, serviços vinculados, horários e bloqueios da equipe na Zodyn.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();

  return (
    <AppShell title="Equipe" description="Quem atende seus clientes">
      {isLoading ? (
        <ListSkeleton label="Carregando equipe" />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 space-y-3 sm:space-y-4">
          <FuncionariosTab pro={pro} readOnly={!canEdit} />
          {/* Equipe sem limite vale nos dois planos, não só no Profissional. */}
          <p className="flex min-h-[52px] min-w-0 items-center gap-2.5 rounded-[18px] bg-medal/10 px-4 py-3.5 text-sm font-semibold text-foreground">
            <Crown aria-hidden className="h-5 w-5 shrink-0 text-medal" />
            <span className="min-w-0">Equipe sem limite nos planos Essencial e Profissional</span>
          </p>
        </div>
      )}
    </AppShell>
  );
}
