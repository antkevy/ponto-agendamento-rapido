import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { slugify } from "@/lib/booking";
import { PhoneInput } from "@/components/phone-input";
import { isValidPhoneBR, onlyDigits } from "@/lib/phone";
import { ImageUpload } from "@/components/image-upload";
import { CopyCheck, ExternalLink } from "lucide-react";
import { AppearanceSettings } from "@/components/appearance-settings";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { SecuritySettings } from "@/components/security-settings";
import { StripeConnectSettings } from "@/components/stripe-connect-settings";
import { DepositSettings } from "@/components/deposit-settings";
import { DepositHelp } from "@/components/deposit-help";
import type { ProfessionalTheme } from "@/lib/appearance";

const CONFIG_TABS = [
  "perfil",
  "localizacao",
  "mensagens",
  "aparencia",
  "pagamentos",
  "seguranca",
] as const;
type ConfigTab = (typeof CONFIG_TABS)[number];

/*
 * Configurações agrupadas em Negócio (perfil, localização, mensagens,
 * aparência e pagamentos do estabelecimento) e Conta (segurança do
 * usuário). ?tab= dá endereço próprio a cada aba, ex.:
 * /app/configuracoes?tab=pagamentos. O valor antigo "apariencia" continua
 * aceito e cai na aba Aparência.
 */
export const Route = createFileRoute("/app/configuracoes")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  head: () =>
    privatePageMetadata(
      "Configurações — Agendaí",
      "Gerencie a identidade visual, segurança e conexão Stripe do seu estabelecimento no Agendaí.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const qc = useQueryClient();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const normalizedTab = tab === "apariencia" ? "aparencia" : tab;
  const activeTab: ConfigTab = (CONFIG_TABS as readonly string[]).includes(normalizedTab ?? "")
    ? (normalizedTab as ConfigTab)
    : "perfil";
  const [form, setForm] = useState({
    business_name: "",
    slug: "",
    description: "",
    address: "",
    phone: "",
    logo_url: "",
    msg_confirmed: "",
    msg_cancelled: "",
  });

  useEffect(() => {
    if (!pro) return;
    const fresh = {
      business_name: pro.business_name,
      slug: pro.slug,
      description: pro.description ?? "",
      address: pro.address ?? "",
      phone: onlyDigits(pro.phone ?? ""),
      logo_url: pro.logo_url ?? "",
      msg_confirmed: pro.msg_confirmed ?? "",
      msg_cancelled: pro.msg_cancelled ?? "",
    };
    // Um refetch em background não pode apagar o que o usuário está digitando.
    setForm((current) => {
      const isPristine =
        current.business_name === "" && current.slug === "" && current.description === "";
      const wasEdited = (Object.keys(fresh) as (keyof typeof fresh)[]).some(
        (key) => current[key] !== fresh[key],
      );
      return isPristine || !wasEdited ? fresh : current;
    });
  }, [pro]);

  const save = useMutation({
    mutationFn: async () => {
      if (form.phone && !isValidPhoneBR(form.phone))
        throw new Error("Telefone incompleto. Use (XX) XXXXX-XXXX.");
      const slug = slugify(form.slug) || slugify(form.business_name);
      const { error } = await supabase
        .from(db.profissionais)
        .update({
          business_name: form.business_name.trim(),
          slug,
          description: form.description || null,
          address: form.address || null,
          phone: form.phone || null,
          logo_url: form.logo_url || null,
          msg_confirmed: form.msg_confirmed.trim() || null,
          msg_cancelled: form.msg_cancelled.trim() || null,
        })
        .eq("id", pro!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Salvo!");
      qc.invalidateQueries({ queryKey: ["my-professional"] });
    },
    onError: (e: Error) =>
      toast.error(e.message.includes("duplicate") ? "Este endereço já está em uso." : e.message),
  });

  // Salvar por aba: só Perfil, Localização e Mensagens usam este
  // formulário. Aparência, Pagamentos e Segurança salvam nos próprios
  // componentes, então o botão global antigo (que não salvava essas
  // abas) saiu e cada aba do formulário tem o seu.
  const saveButton = (
    <button
      type="submit"
      disabled={save.isPending}
      className="btn-brand sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-10 inline-flex min-h-[52px] w-full items-center justify-center rounded-full px-6 shadow-[var(--shadow-card)] disabled:opacity-60 sm:static sm:min-h-[44px] sm:w-auto sm:shadow-none"
    >
      {save.isPending ? "Salvando..." : "Salvar alterações"}
    </button>
  );

  return (
    <AppShell
      title="Configurações"
      description="Negócio: perfil, localização, mensagens, aparência e pagamentos. Conta: segurança."
    >
      {isLoading ? (
        <div role="status" aria-label="Carregando configurações" className="max-w-2xl space-y-3">
          <div className="skeleton h-[104px] !rounded-3xl" aria-hidden />
          <div className="skeleton h-[52px] w-full !rounded-full" aria-hidden />
          <div className="skeleton h-72 !rounded-3xl" aria-hidden />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
          className="space-y-6"
        >
          <div className="flex min-w-0 max-w-4xl flex-col gap-3 rounded-3xl bg-medal p-5 text-medal-foreground shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="min-w-0">
              <p className="text-xs font-medium text-medal-foreground/80">Sua página pública</p>
              <p className="mt-1 break-all font-mono text-sm font-semibold">
                /p/{form.slug || pro.slug}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <a
                href={`/p/${form.slug || pro.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-medal-foreground px-5 py-2.5 text-sm font-semibold text-medal transition-opacity duration-150 hover:opacity-90"
              >
                <ExternalLink className="h-4 w-4" /> Ver página
              </a>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(
                    `${window.location.origin}/p/${form.slug || pro.slug}`,
                  );
                  toast.success("Link copiado!");
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-medal-foreground/15 px-5 py-2.5 text-sm font-semibold text-medal-foreground transition-colors duration-150 hover:bg-medal-foreground/25"
              >
                <CopyCheck className="h-4 w-4" /> Copiar link
              </button>
            </div>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(value) =>
              void navigate({
                to: "/app/configuracoes",
                search: { tab: value === "perfil" ? undefined : value },
                replace: true,
              })
            }
            className="w-full"
          >
            <div className="max-w-4xl space-y-3">
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
                <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground sm:w-16">
                  Negócio
                </span>
                <TabsList className={pillListCls}>
                  <TabsTrigger value="perfil" className={pillTriggerCls}>
                    Perfil
                  </TabsTrigger>
                  <TabsTrigger value="localizacao" className={pillTriggerCls}>
                    Localização & Contato
                  </TabsTrigger>
                  <TabsTrigger value="mensagens" className={pillTriggerCls}>
                    Mensagens
                  </TabsTrigger>
                  <TabsTrigger value="aparencia" className={pillTriggerCls}>
                    Aparência
                  </TabsTrigger>
                  <TabsTrigger value="pagamentos" className={pillTriggerCls}>
                    Pagamentos
                  </TabsTrigger>
                </TabsList>
              </div>
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2">
                <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground sm:w-16">
                  Conta
                </span>
                <TabsList className={pillListCls}>
                  <TabsTrigger value="seguranca" className={pillTriggerCls}>
                    Segurança
                  </TabsTrigger>
                </TabsList>
              </div>
            </div>

            <TabsContent value="perfil" className="max-w-2xl space-y-6">
              <div className="card-elevated space-y-5 p-5 sm:p-6">
                <h3 className="text-lg font-bold tracking-tight">Perfil do negócio</h3>
                <F label="Nome do negócio">
                  <input
                    required
                    value={form.business_name}
                    onChange={(e) => setForm({ ...form, business_name: e.target.value })}
                    placeholder="Ex.: Barbearia do João"
                    className={cls}
                  />
                </F>
                <F label="Descrição">
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className={cls}
                    placeholder="Fale um pouco sobre seu negócio..."
                  />
                </F>
                <ImageUpload
                  value={form.logo_url}
                  onChange={(v) => setForm({ ...form, logo_url: v })}
                  label="Logo do negócio"
                  shape="circle"
                  folder="logos"
                />
              </div>

              <div className="card-elevated space-y-5 p-5 sm:p-6">
                <h3 className="text-lg font-bold tracking-tight">Endereço público</h3>
                <p className="text-xs text-muted-foreground -mt-3">
                  URL que seus clientes usam para agendar.
                </p>
                <F
                  label="Endereço da página"
                  hint={`agendai.com.br/p/${form.slug || "seu-negocio"}`}
                >
                  <input
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="meu-negocio"
                    className={cls}
                  />
                </F>
              </div>
              {saveButton}
            </TabsContent>

            <TabsContent value="localizacao" className="max-w-2xl space-y-6">
              <div className="card-elevated space-y-5 p-5 sm:p-6">
                <h3 className="text-lg font-bold tracking-tight">Localização</h3>
                <F label="Endereço físico">
                  <input
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="Rua, número, bairro..."
                    className={cls}
                  />
                </F>
              </div>

              <div className="card-elevated space-y-5 p-5 sm:p-6">
                <h3 className="text-lg font-bold tracking-tight">Contato</h3>
                <F label="Telefone de contato">
                  <PhoneInput
                    value={form.phone}
                    onChange={(v) => setForm({ ...form, phone: v })}
                    className={cls}
                  />
                </F>
              </div>
              {saveButton}
            </TabsContent>

            <TabsContent value="mensagens" className="max-w-2xl space-y-6">
              <div className="card-elevated space-y-5 p-5 sm:p-6">
                <h3 className="text-lg font-bold tracking-tight">Mensagens do WhatsApp</h3>
                <p className="text-xs text-muted-foreground -mt-3">
                  Use{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{nome}"}
                  </code>
                  ,{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{negocio}"}
                  </code>
                  ,{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{servico}"}
                  </code>
                  ,{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{valor}"}
                  </code>
                  ,{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{data}"}
                  </code>
                  ,{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-semibold text-foreground">
                    {"{horario}"}
                  </code>{" "}
                  para personalizar.
                </p>
                <F label="Agendado">
                  <textarea
                    rows={4}
                    value={form.msg_confirmed}
                    onChange={(e) => setForm({ ...form, msg_confirmed: e.target.value })}
                    className={cls}
                    placeholder={
                      "Olá {nome}! Seu agendamento na {negocio} está agendado!\n\nData: {data}\nHorário: {horario}\nServiço: {servico}\nValor: {valor}"
                    }
                  />
                </F>
                <F label="Cancelado">
                  <textarea
                    rows={4}
                    value={form.msg_cancelled}
                    onChange={(e) => setForm({ ...form, msg_cancelled: e.target.value })}
                    className={cls}
                    placeholder={
                      "Olá {nome}! Notamos que você cancelou seu agendamento na {negocio}.\n\nSe precisar de ajuda ou quiser remarcar, é só nos chamar!"
                    }
                  />
                </F>
              </div>
              {saveButton}
            </TabsContent>

            <TabsContent value="aparencia" className="max-w-4xl space-y-6">
              <p className="text-sm text-muted-foreground">
                As alterações desta aba são salvas nos próprios botões dela.
              </p>
              <AppearanceSettings
                proId={pro.id}
                initialTheme={pro.theme_colors as ProfessionalTheme | null}
              />
            </TabsContent>

            <TabsContent value="pagamentos" className="max-w-2xl space-y-6">
              <p className="text-sm text-muted-foreground">
                As alterações desta aba são salvas nos próprios botões dela.
              </p>
              <StripeConnectSettings />
              <DepositHelp />
              <DepositSettings />
            </TabsContent>

            <TabsContent value="seguranca" className="max-w-2xl space-y-6">
              <p className="text-sm text-muted-foreground">
                Segurança da sua conta de usuário. As alterações são salvas nos próprios botões
                desta aba.
              </p>
              <SecuritySettings />
            </TabsContent>
          </Tabs>
        </form>
      )}
    </AppShell>
  );
}

/* Abas em pílula na linguagem do Catálogo; a lista rola na horizontal
   dentro dela mesma no mobile, sem empurrar a página. */
const pillListCls =
  "h-auto min-w-0 flex-1 justify-start gap-0.5 overflow-x-auto rounded-full border border-border bg-card p-1 shadow-[var(--shadow-card)] sm:gap-1";
const pillTriggerCls =
  "min-h-[44px] shrink-0 rounded-full px-3 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground sm:px-4 data-[state=active]:bg-medal data-[state=active]:text-medal-foreground data-[state=active]:shadow-none data-[state=active]:hover:text-medal-foreground";

const cls =
  "mt-1 min-h-[48px] w-full min-w-0 rounded-2xl border border-border bg-background px-4 py-2.5 text-base outline-none sm:text-sm transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";
function F({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && (
        <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">{hint}</span>
      )}
    </label>
  );
}
