import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useUserRole } from "@/hooks/use-user-role";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BloqueiosTab, HorariosTab } from "@/components/disponibilidade-tabs";
import { ListSkeleton, pillTabsListCls, pillTabsTriggerCls } from "@/components/catalogo-shared";

const DISPONIBILIDADE_TABS = ["horarios", "bloqueios"] as const;
type DisponibilidadeTab = (typeof DISPONIBILIDADE_TABS)[number];

/*
 * Disponibilidade é quando o negócio atende: horário de funcionamento
 * semanal e bloqueios do estabelecimento. Antes eram abas escondidas
 * dentro de Serviços; agora têm tela e URL próprias, com ?tab= para
 * link direto (/app/disponibilidade?tab=bloqueios).
 */
export const Route = createFileRoute("/app/disponibilidade")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  head: () =>
    privatePageMetadata(
      "Disponibilidade — Agendaí",
      "Horários de funcionamento e bloqueios do seu estabelecimento no Agendaí.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { canEdit } = useUserRole();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const activeTab: DisponibilidadeTab = (DISPONIBILIDADE_TABS as readonly string[]).includes(
    tab ?? "",
  )
    ? (tab as DisponibilidadeTab)
    : "horarios";

  return (
    <AppShell
      title="Disponibilidade"
      description="Quando você atende: horários de funcionamento e bloqueios."
    >
      {isLoading ? (
        <div className="space-y-4">
          <div className="skeleton h-[52px] w-full !rounded-full sm:w-80" aria-hidden />
          <ListSkeleton label="Carregando disponibilidade" />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            void navigate({
              to: "/app/disponibilidade",
              search: { tab: value === "horarios" ? undefined : value },
              replace: true,
            })
          }
          className="w-full"
        >
          <TabsList className={pillTabsListCls}>
            <TabsTrigger value="horarios" className={pillTabsTriggerCls}>
              Horários
            </TabsTrigger>
            <TabsTrigger value="bloqueios" className={pillTabsTriggerCls}>
              Bloqueios
            </TabsTrigger>
          </TabsList>

          <TabsContent value="horarios" className="space-y-4">
            <HorariosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
          <TabsContent value="bloqueios" className="space-y-4">
            <BloqueiosTab pro={pro} readOnly={!canEdit} />
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
