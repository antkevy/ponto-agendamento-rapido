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
  // ?dia=0..6 (tarefa rápida "Horário de sábado incompleto" = dia 6):
  // abre já rolado e destacado na linha daquele dia da semana.
  validateSearch: (search: Record<string, unknown>): { tab?: string; dia?: number } => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
    dia:
      typeof search.dia === "string" && /^[0-6]$/.test(search.dia)
        ? Number(search.dia)
        : typeof search.dia === "number" &&
            Number.isInteger(search.dia) &&
            search.dia >= 0 &&
            search.dia <= 6
          ? search.dia
          : undefined,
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
  const { tab, dia } = Route.useSearch();

  return (
    <AppShell title="Horários de funcionamento" description="Quando sua loja atende">
      {isLoading ? (
        <ListSkeleton rows={5} label="Carregando horários" />
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <div className="min-w-0 space-y-3 sm:space-y-4">
          <HorariosTab pro={pro} readOnly={!canEdit} highlightWeekday={dia} />
          <BloqueiosTab pro={pro} readOnly={!canEdit} defaultOpen={tab === "bloqueios"} />
        </div>
      )}
    </AppShell>
  );
}
