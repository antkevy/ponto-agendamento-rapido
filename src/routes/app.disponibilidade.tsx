import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { BloqueiosTab, HorariosTab } from "@/components/disponibilidade-tabs";
import { ListSkeleton } from "@/components/catalogo-shared";

/*
 * Horários é quando a loja atende: funcionamento semanal da loja e, logo
 * abaixo, o card "Bloquear um dia" (feriado/folga). Sem abas: as duas
 * coisas vivem na mesma tela, como no conceito. Horários próprios de cada
 * pessoa ficam só em Equipe — nada duplicado aqui. O link direto antigo
 * /app/disponibilidade?tab=bloqueios continua valendo e já abre o
 * formulário de bloqueio.
 */
export const Route = createFileRoute("/app/disponibilidade")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  head: () =>
    privatePageMetadata(
      "Horários de funcionamento — Zodyn",
      "Horários de funcionamento e bloqueios do seu estabelecimento na Zodyn.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();
  const { tab } = Route.useSearch();

  return (
    <AppShell title="Horários de funcionamento" description="Quando sua loja atende">
      {isLoading ? (
        <ListSkeleton rows={5} label="Carregando horários" />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 space-y-3 sm:space-y-4">
          <HorariosTab pro={pro} readOnly={!canEdit} />
          <BloqueiosTab pro={pro} readOnly={!canEdit} defaultOpen={tab === "bloqueios"} />
        </div>
      )}
    </AppShell>
  );
}
