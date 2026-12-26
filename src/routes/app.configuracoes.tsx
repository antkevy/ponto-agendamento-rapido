import { privatePageMetadata } from "@/lib/page-metadata";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { OnboardingCard } from "@/components/onboarding-card";
import { useMyProfessional } from "@/hooks/use-my-professional";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { slugify } from "@/lib/booking";
import { PhoneInput } from "@/components/phone-input";
import { isValidPhoneBR, onlyDigits } from "@/lib/phone";
import { ImageUpload } from "@/components/image-upload";
import { HelpLabel, HelpTip } from "@/components/help-tip";
import {
  BellRing,
  Check,
  ChevronRight,
  CopyCheck,
  CreditCard,
  ExternalLink,
  Globe,
  LogOut,
  ShieldCheck,
  Store,
  Wallet,
} from "lucide-react";
import { AppearanceSettings } from "@/components/appearance-settings";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { SecuritySettings } from "@/components/security-settings";
import { StripeConnectSettings } from "@/components/stripe-connect-settings";
import { DepositSettings } from "@/components/deposit-settings";
import { ProductOrderSettings } from "@/components/product-order-settings";
import { SaasPlanSettings } from "@/components/saas-plan-settings";
import { TemplateTextarea } from "@/components/template-textarea";
import { DepositHelp } from "@/components/deposit-help";
import { LojaChecklist, PagamentosSimples } from "@/components/loja-simples";
import { LocationMapPicker, type LatLng } from "@/components/location-map-picker";
import type { ProfessionalTheme } from "@/lib/appearance";

/* Abas visíveis, numa fileira só. Localização & Contato fundiu no Perfil
   (endereço e telefone são identidade do negócio). */
const CONFIG_TABS = [
  "loja",
  "perfil",
  "aparencia",
  "pagamentos",
  "plano",
  "mensagens",
  "seguranca",
] as const;
type ConfigTab = (typeof CONFIG_TABS)[number];

/* Deep links antigos continuam valendo: ?tab=localizacao cai no Perfil
   (e rola até a seção Localização & contato) e o erro antigo
   "apariencia" cai em Aparência. */
function resolveTab(tab: string | undefined): ConfigTab {
  if (tab === "localizacao") return "perfil";
  if (tab === "apariencia") return "aparencia";
  return (CONFIG_TABS as readonly string[]).includes(tab ?? "") ? (tab as ConfigTab) : "loja";
}

/* Só Perfil e Mensagens usam o formulário desta página e a barra de
   salvar. Aparência, Pagamentos e Segurança têm ações próprias dentro
   dos cards, sem aviso explicando isso. */
const FORM_TABS: readonly ConfigTab[] = ["perfil", "mensagens"];

type FormValues = {
  business_name: string;
  slug: string;
  description: string;
  address: string;
  lat: number | null;
  lng: number | null;
  phone: string;
  logo_url: string;
  msg_confirmed: string;
  msg_cancelled: string;
};
const FORM_KEYS = [
  "business_name",
  "slug",
  "description",
  "address",
  "lat",
  "lng",
  "phone",
  "logo_url",
  "msg_confirmed",
  "msg_cancelled",
] as const satisfies readonly (keyof FormValues)[];

function isDirtyForm(form: FormValues, baseline: FormValues | null) {
  return baseline !== null && FORM_KEYS.some((key) => form[key] !== baseline[key]);
}

/*
 * ?tab= dá endereço próprio a cada aba, ex.:
 * /app/configuracoes?tab=pagamentos. Perfil é o padrão, sem parâmetro.
 */
export const Route = createFileRoute("/app/configuracoes")({
  validateSearch: (search: Record<string, unknown>) => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  head: () =>
    privatePageMetadata(
      "Configurações — Zodyn",
      "Gerencie a identidade visual, segurança e conexão Stripe do seu estabelecimento na Zodyn.",
    ),
  component: Page,
});

function Page() {
  const { data: pro, isLoading } = useMyProfessional();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const activeTab = resolveTab(tab);

  const [form, setForm] = useState<FormValues>({
    business_name: "",
    slug: "",
    description: "",
    address: "",
    lat: null,
    lng: null,
    phone: "",
    logo_url: "",
    msg_confirmed: "",
    msg_cancelled: "",
  });
  /* Último estado salvo/carregado: é contra ele que a barra de salvar e o
     aviso de troca de aba decidem se há alteração pendente. */
  const [baseline, setBaseline] = useState<FormValues | null>(null);
  const [pendingTab, setPendingTab] = useState<ConfigTab | null>(null);
  const [copied, setCopied] = useState(false);
  const formRef = useRef(form);
  const baselineRef = useRef(baseline);
  const tabsWrapRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const firstTabScrollRef = useRef(true);

  useEffect(() => {
    formRef.current = form;
  }, [form]);
  useEffect(() => {
    baselineRef.current = baseline;
  }, [baseline]);

  useEffect(() => {
    if (!pro) return;
    const fresh: FormValues = {
      business_name: pro.business_name,
      slug: pro.slug,
      description: pro.description ?? "",
      address: pro.address ?? "",
      lat: pro.lat ?? null,
      lng: pro.lng ?? null,
      phone: onlyDigits(pro.phone ?? ""),
      logo_url: pro.logo_url ?? "",
      msg_confirmed: pro.msg_confirmed ?? "",
      msg_cancelled: pro.msg_cancelled ?? "",
    };
    const current = formRef.current;
    // Sem baseline ainda = primeira carga; depois disso, campo vazio é
    // edição do usuário e não pode ser sobrescrito por refetch.
    const isPristine = baselineRef.current === null;
    // Um refetch em background não pode apagar o que o usuário está
    // digitando; sem edição pendente, o dado novo entra no formulário.
    if (isPristine || !isDirtyForm(current, baselineRef.current)) {
      setForm(fresh);
      setBaseline(fresh);
    } else if (!isDirtyForm(current, fresh)) {
      // O servidor alcançou o que está na tela (ex.: salvou em outra aba).
      setBaseline(fresh);
    }
  }, [pro]);

  /* Deep link antigo de localização: abre o Perfil já na seção fundida. */
  const proId = pro?.id;
  useEffect(() => {
    if (tab !== "localizacao" || !proId) return;
    document
      .getElementById("config-localizacao")
      ?.scrollIntoView({ behavior: "auto", block: "start" });
  }, [tab, proId]);

  /* Aba ativa sempre visível na fileira rolável (deep link p/ Segurança
     no mobile, por exemplo). Rola só a lista, nunca a página. */
  useEffect(() => {
    const list = tabsWrapRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    const active = list?.querySelector<HTMLElement>('[data-state="active"]');
    if (!list || !active) return;
    list.scrollTo({
      left: active.offsetLeft - (list.clientWidth - active.clientWidth) / 2,
      behavior: firstTabScrollRef.current ? "auto" : "smooth",
    });
    firstTabScrollRef.current = false;
  }, [activeTab, proId]);

  useEffect(() => {
    if (!pendingTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPendingTab(null);
        returnFocusRef.current?.focus();
        return;
      }
      if (e.key !== "Tab") return;
      // Mantém o foco dentro do diálogo enquanto ele está aberto.
      const buttons =
        dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])");
      if (!buttons || buttons.length === 0) return;
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingTab]);

  const isDirty = isDirtyForm(form, baseline);
  const showSaveBar = isDirty && FORM_TABS.includes(activeTab);

  const save = useMutation({
    mutationFn: async (snapshot: FormValues) => {
      if (snapshot.phone && !isValidPhoneBR(snapshot.phone))
        throw new Error("Telefone incompleto. Use (XX) XXXXX-XXXX.");
      const slug = slugify(snapshot.slug) || slugify(snapshot.business_name);
      const { error } = await supabase
        .from(db.profissionais)
        .update({
          business_name: snapshot.business_name.trim(),
          slug,
          description: snapshot.description || null,
          address: snapshot.address || null,
          lat: snapshot.lat,
          lng: snapshot.lng,
          phone: snapshot.phone || null,
          logo_url: snapshot.logo_url || null,
          msg_confirmed: snapshot.msg_confirmed.trim() || null,
          msg_cancelled: snapshot.msg_cancelled.trim() || null,
        })
        .eq("id", pro!.id);
      if (error) throw error;
      // Como ficou gravado, para a barra sumir sem esperar o refetch e o
      // slug exibido ser o normalizado, não o digitado.
      return {
        ...snapshot,
        business_name: snapshot.business_name.trim(),
        slug,
        msg_confirmed: snapshot.msg_confirmed.trim(),
        msg_cancelled: snapshot.msg_cancelled.trim(),
      } satisfies FormValues;
    },
    onSuccess: (saved, snapshot) => {
      toast.success("Salvo!");
      setBaseline(saved);
      // Se editou durante o salvamento, a edição nova fica e continua
      // pendente; senão o formulário assume os valores normalizados.
      setForm((current) => (isDirtyForm(current, snapshot) ? current : saved));
      qc.invalidateQueries({ queryKey: ["my-professional"] });
    },
    onError: (e: Error) =>
      toast.error(e.message.includes("duplicate") ? "Este endereço já está em uso." : e.message),
  });

  function navigateTab(value: ConfigTab) {
    void navigate({
      to: "/app/configuracoes",
      search: { tab: value === "loja" ? undefined : value },
      replace: true,
    });
  }

  function handleTabChange(value: string) {
    const next = value as ConfigTab;
    if (next === activeTab) return;
    // Perfil <-> Mensagens compartilham o formulário e a barra de salvar,
    // então trocar entre elas não esconde nada. Sair para uma aba de ações
    // próprias com alteração pendente pede confirmação antes.
    if (isDirty && FORM_TABS.includes(activeTab) && !FORM_TABS.includes(next)) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingTab(next);
      return;
    }
    navigateTab(next);
  }

  function closePending() {
    setPendingTab(null);
    returnFocusRef.current?.focus();
  }

  /* Completude do perfil: só os campos opcionais que o cliente vê. */
  const completeness = [
    { label: "logo", done: form.logo_url.trim() !== "" },
    { label: "descrição", done: form.description.trim() !== "" },
    { label: "endereço", done: form.address.trim() !== "" || form.lat != null },
    { label: "telefone", done: isValidPhoneBR(form.phone) },
  ];
  const completenessDone = completeness.filter((item) => item.done).length;
  const completenessPercent = Math.round((completenessDone / completeness.length) * 100);
  const completenessMissing = completeness.filter((item) => !item.done).map((item) => item.label);

  /* Faixa e ações apontam para a página publicada, não para um slug
     ainda não salvo digitado no Perfil. */
  const publicSlug = pro?.slug || form.slug;
  /* Identidade da conta: nome do login quando existe, senão o nome do
     negócio; e-mail é o da sessão. Nada inventado. */
  const accountName =
    (typeof user?.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()) ||
    (typeof user?.user_metadata?.name === "string" && user.user_metadata.name.trim()) ||
    pro?.business_name ||
    "";
  const accountInitials = accountName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((_, i, parts) => i === 0 || i === parts.length - 1)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");

  return (
    <AppShell
      title={
        ["loja", "pagamentos", "aparencia", "plano"].includes(activeTab)
          ? undefined
          : "Configurações"
      }
      description={
        ["loja", "pagamentos", "aparencia", "plano"].includes(activeTab)
          ? undefined
          : "Sua loja, perfil, aparência, pagamentos, mensagens e segurança."
      }
    >
      {isLoading ? (
        <div
          role="status"
          aria-label="Carregando configurações"
          className="w-full max-w-3xl space-y-4"
        >
          {activeTab !== "seguranca" && (
            <div className="skeleton h-[52px] w-full !rounded-full" aria-hidden />
          )}
          <div className="skeleton h-[52px] w-full !rounded-full" aria-hidden />
          <div className="skeleton h-72 !rounded-[18px]" aria-hidden />
        </div>
      ) : !pro ? (
        <OnboardingCard />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(form);
          }}
          className="grid w-full min-w-0 items-start gap-8 xl:grid-cols-[248px_minmax(0,1fr)]"
        >
          <aside aria-label="Seções de configurações" className="sticky top-24 hidden xl:block">
            <nav className="space-y-1">
              {(
                [
                  { tab: "loja" as const, label: "Minha loja", icon: Store },
                  { tab: "pagamentos" as const, label: "Pagamentos", icon: Wallet },
                  { tab: "aparencia" as const, label: "Minha página", icon: Globe },
                ] as const
              ).map((item) =>
                "href" in item ? (
                  <Link
                    key={item.label}
                    to={item.href as never}
                    className="flex min-h-[52px] items-center gap-3.5 rounded-xl px-4 text-[15px] font-medium text-foreground/75 transition-colors hover:bg-medal/[0.07] hover:text-foreground"
                  >
                    <item.icon className="h-5 w-5 shrink-0" /> {item.label}
                  </Link>
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => handleTabChange(item.tab)}
                    aria-current={activeTab === item.tab ? "page" : undefined}
                    className={`flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] transition-colors ${
                      activeTab === item.tab
                        ? "bg-medal/10 font-semibold text-medal"
                        : "font-medium text-foreground/75 hover:bg-medal/[0.07] hover:text-foreground"
                    }`}
                  >
                    <item.icon className="h-5 w-5 shrink-0" /> {item.label}
                    {activeTab === item.tab && <ChevronRight className="ml-auto h-4 w-4" />}
                  </button>
                ),
              )}
              <div className="my-3 border-t border-border" />
              {(
                [
                  { tab: "perfil" as const, label: "Perfil do negócio", icon: Store },
                  { tab: "plano" as const, label: "Minha conta", icon: CreditCard },
                  { tab: "mensagens" as const, label: "Mensagens", icon: BellRing },
                  { tab: "seguranca" as const, label: "Segurança", icon: ShieldCheck },
                ] as const
              ).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleTabChange(item.tab)}
                  aria-current={activeTab === item.tab ? "page" : undefined}
                  className={`flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] transition-colors ${
                    activeTab === item.tab
                      ? "bg-medal/10 font-semibold text-medal"
                      : "font-medium text-foreground/75 hover:bg-medal/[0.07] hover:text-foreground"
                  }`}
                >
                  <item.icon className="h-5 w-5 shrink-0" /> {item.label}
                  {activeTab === item.tab && <ChevronRight className="ml-auto h-4 w-4" />}
                </button>
              ))}
            </nav>
          </aside>
          <div className="min-w-0 space-y-4 sm:space-y-6">
            {/* Faixa compacta da página pública: uma linha só, e some em
              Segurança, que é conta do usuário, não do estabelecimento. */}
            {activeTab !== "seguranca" &&
              activeTab !== "loja" &&
              activeTab !== "pagamentos" &&
              activeTab !== "aparencia" &&
              activeTab !== "plano" && (
                <div className="flex min-w-0 max-w-3xl items-center gap-2 rounded-2xl bg-medal py-1.5 pl-4 pr-1.5 text-medal-foreground shadow-[var(--shadow-card)]">
                  <span className="sr-only">Sua página pública:</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">
                    /p/{publicSlug}
                  </span>
                  <button
                    type="button"
                    aria-label="Copiar link da página pública"
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        `${window.location.origin}/p/${publicSlug}`,
                      );
                      toast.success("Link copiado!");
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 2000);
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 panel-btn bg-medal-foreground/15 px-3.5 text-sm font-semibold text-medal-foreground transition-colors duration-150 hover:bg-medal-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-medal-foreground sm:px-4"
                  >
                    {copied ? <Check className="h-4 w-4" /> : <CopyCheck className="h-4 w-4" />}
                    Copiar
                  </button>
                  <a
                    href={`/p/${publicSlug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Abrir página pública em nova aba"
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 panel-btn bg-medal-foreground px-3.5 text-sm font-semibold text-medal transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-medal sm:px-4"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Abrir
                  </a>
                </div>
              )}

            <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full min-w-0">
              <div ref={tabsWrapRef} className="min-w-0 max-w-3xl xl:hidden">
                <TabsList className={pillListCls}>
                  <TabsTrigger value="loja" className={pillTriggerCls}>
                    Minha loja
                  </TabsTrigger>
                  <TabsTrigger value="perfil" className={pillTriggerCls}>
                    Perfil
                  </TabsTrigger>
                  <TabsTrigger value="aparencia" className={pillTriggerCls}>
                    Minha página
                  </TabsTrigger>
                  <TabsTrigger value="pagamentos" className={pillTriggerCls}>
                    Pagamentos
                  </TabsTrigger>
                  <TabsTrigger value="plano" className={pillTriggerCls}>
                    Minha conta
                  </TabsTrigger>
                  <TabsTrigger value="mensagens" className={pillTriggerCls}>
                    Mensagens
                  </TabsTrigger>
                  {/* Segurança é conta, não negócio: divisor em vez de fileira. */}
                  <span aria-hidden className="mx-1 h-6 w-px shrink-0 self-center bg-border" />
                  <TabsTrigger value="seguranca" className={pillTriggerCls}>
                    Segurança
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="loja" className={`${tabContentCls} max-w-3xl`}>
                <LojaChecklist />
              </TabsContent>

              <TabsContent value="perfil" className={`${tabContentCls} max-w-3xl`}>
                <div className="card-elevated space-y-6 p-5 sm:p-6">
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <h3 className="text-lg font-bold tracking-tight">Perfil do negócio</h3>
                      <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                        {completenessPercent === 100
                          ? "Perfil completo"
                          : `${completenessPercent}% completo`}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Completude do perfil"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={completenessPercent}
                      className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        aria-hidden
                        className="h-full panel-btn bg-medal transition-[width] duration-300"
                        style={{ width: `${completenessPercent}%` }}
                      />
                    </div>
                    {completenessMissing.length > 0 && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Falta preencher: {completenessMissing.join(", ")}.
                      </p>
                    )}
                  </div>

                  <section aria-labelledby="config-identidade" className="space-y-5">
                    <h4 id="config-identidade" className={sectionTitleCls}>
                      Identidade
                    </h4>
                    <ImageUpload
                      value={form.logo_url}
                      onChange={(v) => setForm({ ...form, logo_url: v })}
                      label="Logo do negócio"
                      help={{
                        purpose:
                          "identifica seu negócio no topo da página pública e passa confiança ao cliente.",
                        how: "toque em Selecionar imagem e envie uma foto quadrada (PNG, JPG ou WEBP, até 3 MB), ou cole a URL da imagem na aba URL.",
                      }}
                      shape="circle"
                      folder="logos"
                    />
                    <F
                      label="Nome do negócio"
                      help={{
                        purpose: "é o nome que o cliente vê na página pública e nas mensagens.",
                        how: "escreva o nome como ele é conhecido, ex.: Barbearia do João.",
                      }}
                    >
                      <input
                        required
                        value={form.business_name}
                        onChange={(e) => setForm({ ...form, business_name: e.target.value })}
                        placeholder="Ex.: Barbearia do João"
                        className={cls}
                      />
                    </F>
                    <F
                      label="Descrição"
                      help={{
                        purpose:
                          "apresenta seu negócio na página pública e ajuda o cliente a decidir agendar.",
                        how: "escreva 1 ou 2 frases curtas sobre o que você faz e seu diferencial. É opcional.",
                      }}
                    >
                      <textarea
                        rows={3}
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                        className={cls}
                        placeholder="Fale um pouco sobre seu negócio..."
                      />
                    </F>
                  </section>

                  <section
                    aria-labelledby="config-endereco-publico"
                    className="space-y-5 border-t border-border pt-6"
                  >
                    <div>
                      <h4 id="config-endereco-publico" className={sectionTitleCls}>
                        Endereço público
                      </h4>
                      <p className="mt-1 text-xs text-muted-foreground">
                        URL que seus clientes usam para agendar.
                      </p>
                    </div>
                    <F
                      label="Endereço da página"
                      help={{
                        purpose: "é o link que você divulga para os clientes agendarem online.",
                        how: "use letras minúsculas, números e hífen, sem espaços nem acentos, ex.: barbearia-do-joao. Se mudar, o link antigo para de funcionar.",
                      }}
                      hint={`zodyn.lovable.app/p/${form.slug || "seu-negocio"}`}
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
                  </section>

                  <section
                    id="config-localizacao"
                    aria-labelledby="config-localizacao-titulo"
                    className="scroll-mt-24 space-y-5 border-t border-border pt-6"
                  >
                    <h4 id="config-localizacao-titulo" className={sectionTitleCls}>
                      Localização & contato
                    </h4>
                    <F
                      label="Endereço físico"
                      help={{
                        purpose:
                          "mostra onde fica seu negócio na página pública e ajuda na busca do mapa abaixo.",
                        how: "escreva rua, número, bairro, cidade - UF, ex.: Rua A, 78 - Centro, Brejo Santo - CE. É opcional se marcar o pin.",
                      }}
                    >
                      <input
                        value={form.address}
                        onChange={(e) => setForm({ ...form, address: e.target.value })}
                        placeholder="Rua, número, bairro, cidade - UF"
                        className={cls}
                      />
                    </F>
                    <div>
                      <p className="mb-1.5">
                        <HelpLabel
                          label="Local exato no mapa"
                          purpose="marca o ponto exato do negócio; o cliente toca e abre a rota no mapa."
                          how="busque o endereço ou toque no mapa para colocar o pin e arraste para ajustar. Depois salve as alterações."
                        />
                      </p>
                      <LocationMapPicker
                        value={
                          form.lat != null && form.lng != null
                            ? { lat: form.lat, lng: form.lng }
                            : null
                        }
                        address={form.address}
                        city={pro.city}
                        onChange={(next: LatLng | null) =>
                          setForm((current) => ({
                            ...current,
                            lat: next?.lat ?? null,
                            lng: next?.lng ?? null,
                          }))
                        }
                      />
                    </div>
                    <F
                      label="Telefone de contato"
                      help={{
                        purpose:
                          "é o número que o cliente usa para ligar ou chamar no WhatsApp pela página pública.",
                        how: "digite o WhatsApp do negócio com DDD, ex.: (85) 99999-9999.",
                      }}
                    >
                      <PhoneInput
                        value={form.phone}
                        onChange={(v) => setForm({ ...form, phone: v })}
                        className={cls}
                      />
                    </F>
                  </section>
                </div>
              </TabsContent>

              <TabsContent value="aparencia" className={`${tabContentCls} max-w-3xl`}>
                {/* Minha página: título próprio e preview real nesta aba
                    (não em Pagamentos). */}
                <div>
                  <h2 className="text-[34px] font-bold leading-[1.12] tracking-tight text-foreground lg:text-[38px]">
                    Minha página
                  </h2>
                  <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
                    É assim que o cliente vê seu negócio ao agendar. Escolha a cor e confira na
                    pré-visualização com seus dados reais.
                  </p>
                </div>
                <AppearanceSettings
                  proId={pro.id}
                  initialTheme={pro.theme_colors as ProfessionalTheme | null}
                  page={{
                    businessName: pro.business_name,
                    slug: publicSlug,
                    description: pro.description,
                    logoUrl: pro.logo_url,
                  }}
                />
              </TabsContent>

              <TabsContent value="pagamentos" className={tabContentCls}>
                {/* Simples primeiro (interruptores que salvam sozinhos) e os
                  detalhes de sempre logo abaixo, sem perder nada. */}
                <div className="min-w-0 max-w-3xl">
                  <div className="min-w-0 space-y-4 sm:space-y-6">
                    <PagamentosSimples />
                    <details className="group">
                      <summary className="panel-btn flex min-h-[52px] cursor-pointer list-none items-center justify-between border border-border bg-card px-5 font-semibold shadow-[var(--shadow-card)] [&::-webkit-details-marker]:hidden">
                        Detalhes e ajustes avançados
                        <ChevronRight className="h-5 w-5 transition-transform group-open:rotate-90" />
                      </summary>
                      <div className="mt-4 space-y-4 sm:space-y-6">
                        <StripeConnectSettings />
                        <DepositSettings hidePrepayToggle />
                        <ProductOrderSettings hideMainToggle />
                        <DepositHelp />
                      </div>
                    </details>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="plano" className={`${tabContentCls} max-w-3xl`}>
                {/* Minha conta: identidade, plano compacto e atalhos para
                    os fluxos que já existem (Mensagens, Segurança, Sair).
                    Sem lembrete aqui. */}
                <div>
                  <h2 className="text-[34px] font-bold leading-[1.12] tracking-tight text-foreground lg:text-[38px]">
                    Minha conta
                  </h2>
                  <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
                    Sua identidade, seu plano do Zodyn e o acesso à conta.
                  </p>
                </div>
                <section
                  aria-label="Identidade da conta"
                  className="card-elevated flex min-w-0 items-center gap-3.5 p-5 sm:p-6"
                >
                  <span
                    aria-hidden
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-medal text-sm font-bold text-medal-foreground"
                  >
                    {accountInitials || "?"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold tracking-tight">
                      {accountName || "Sua conta"}
                    </p>
                    {user?.email && (
                      <p className="mt-0.5 truncate text-sm text-muted-foreground">{user.email}</p>
                    )}
                  </div>
                </section>
                <SaasPlanSettings />
                <nav aria-label="Conta" className="card-elevated divide-y divide-border p-2">
                  {(
                    [
                      { tab: "mensagens" as const, label: "Mensagens", icon: BellRing },
                      { tab: "seguranca" as const, label: "Segurança", icon: ShieldCheck },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.tab}
                      type="button"
                      onClick={() => handleTabChange(item.tab)}
                      className="flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-3.5 text-left text-[15px] font-medium text-foreground transition-colors hover:bg-medal/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <item.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                      {item.label}
                      <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={async () => {
                      await supabase.auth.signOut();
                      void navigate({ to: "/entrar" });
                    }}
                    className="flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-3.5 text-left text-[15px] font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <LogOut className="h-5 w-5 shrink-0" />
                    Sair
                  </button>
                </nav>
              </TabsContent>

              <TabsContent value="mensagens" className={`${tabContentCls} max-w-3xl`}>
                <div className="card-elevated space-y-5 p-5 sm:p-6">
                  <h3 className="text-lg font-bold tracking-tight">
                    <HelpLabel
                      label="Mensagens do WhatsApp"
                      className="text-lg font-bold tracking-tight"
                      purpose="são os textos enviados ao cliente quando um agendamento é confirmado ou cancelado."
                      how="escreva o texto e use as variáveis entre chaves: elas são trocadas pelos dados reais de cada agendamento. Se deixar vazio, vale o texto padrão."
                    />
                  </h3>
                  <p className="text-xs text-muted-foreground -mt-3">
                    Use{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{nome}"}
                    </code>
                    ,{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{negocio}"}
                    </code>
                    ,{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{servico}"}
                    </code>
                    ,{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{valor}"}
                    </code>
                    ,{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{data}"}
                    </code>
                    ,{" "}
                    <code className="rounded bg-emerald-500/20 px-1 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                      {"{horario}"}
                    </code>{" "}
                    para personalizar.
                  </p>
                  <F
                    label="Agendado"
                    help={{
                      purpose: "mensagem enviada ao cliente quando o agendamento é confirmado.",
                      how: "escreva como você falaria no WhatsApp e use {nome}, {data}, {horario}, {servico} e {valor} onde quiser os dados do agendamento.",
                    }}
                  >
                    <TemplateTextarea
                      rows={4}
                      value={form.msg_confirmed}
                      onChange={(v) => setForm({ ...form, msg_confirmed: v })}
                      placeholder={
                        "Olá {nome}! Seu agendamento na {negocio} está agendado!\n\nData: {data}\nHorário: {horario}\nServiço: {servico}\nValor: {valor}"
                      }
                    />
                  </F>
                  <F
                    label="Cancelado"
                    help={{
                      purpose: "mensagem enviada ao cliente quando um agendamento é cancelado.",
                      how: "escreva um texto curto e educado, convidando a remarcar. Pode usar {nome} e {negocio}.",
                    }}
                  >
                    <TemplateTextarea
                      rows={4}
                      value={form.msg_cancelled}
                      onChange={(v) => setForm({ ...form, msg_cancelled: v })}
                      placeholder={
                        "Olá {nome}! Notamos que você cancelou seu agendamento na {negocio}.\n\nSe precisar de ajuda ou quiser remarcar, é só nos chamar!"
                      }
                    />
                  </F>
                </div>
              </TabsContent>

              <TabsContent value="seguranca" className={`${tabContentCls} max-w-3xl`}>
                <SecuritySettings />
              </TabsContent>
            </Tabs>

            {/* Barra de salvar: só com alteração pendente e só nas abas do
              formulário. Fixa acima da navegação inferior no mobile,
              rodapé do conteúdo no desktop. */}
            {showSaveBar && (
              <div className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 flex min-w-0 animate-in items-center gap-3 rounded-2xl bg-medal py-1.5 pl-4 pr-1.5 text-medal-foreground shadow-[var(--shadow-card)] duration-200 fade-in-0 slide-in-from-bottom-2 lg:static">
                <span aria-hidden className="h-2 w-2 shrink-0 panel-btn bg-medal-foreground" />
                <span aria-live="polite" className="min-w-0 flex-1 truncate text-sm font-medium">
                  Alterações não salvas
                </span>
                <button
                  type="submit"
                  disabled={save.isPending}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center panel-btn bg-medal-foreground px-5 text-sm font-semibold text-medal transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-medal disabled:opacity-60"
                >
                  {save.isPending ? "Salvando..." : "Salvar"}
                </button>
              </div>
            )}

            {pendingTab && (
              <div
                className="fixed inset-0 z-50 flex animate-in items-end justify-center bg-black/50 p-4 duration-200 fade-in-0 sm:items-center"
                onClick={closePending}
              >
                <div
                  ref={dialogRef}
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="config-unsaved-title"
                  aria-describedby="config-unsaved-description"
                  className="w-full max-w-sm space-y-4 rounded-3xl border border-border bg-card p-5 text-foreground shadow-[var(--shadow-card)]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div>
                    <h3 id="config-unsaved-title" className="text-lg font-bold tracking-tight">
                      Alterações não salvas
                    </h3>
                    <p
                      id="config-unsaved-description"
                      className="mt-1 text-sm leading-relaxed text-muted-foreground"
                    >
                      Você alterou o Perfil ou as Mensagens e ainda não salvou. Se trocar de aba
                      agora, as alterações ficam aguardando: volte para Perfil ou Mensagens para
                      salvar.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      autoFocus
                      onClick={closePending}
                      className="btn-brand inline-flex min-h-[48px] items-center justify-center panel-btn px-5 text-sm font-semibold"
                    >
                      Continuar editando
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigateTab(pendingTab);
                        setPendingTab(null);
                        tabsWrapRef.current
                          ?.querySelectorAll<HTMLElement>('[role="tab"]')
                          [CONFIG_TABS.indexOf(pendingTab)]?.focus();
                      }}
                      className="btn-pill-outline inline-flex min-h-[48px] items-center justify-center panel-btn px-5 text-sm font-semibold"
                    >
                      Trocar sem salvar
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </form>
      )}
    </AppShell>
  );
}

/* Abas em pílula numa fileira só; a lista rola na horizontal dentro dela
   mesma no mobile, sem empurrar a página e sem barra de rolagem visível. */
const pillListCls =
  "relative h-auto w-full min-w-0 justify-start gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-1.5 shadow-[var(--shadow-card)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const pillTriggerCls =
  "min-h-[44px] shrink-0 rounded-xl px-3.5 text-sm font-semibold text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4 data-[state=active]:bg-medal/10 data-[state=active]:text-medal data-[state=active]:shadow-none data-[state=active]:hover:text-medal";

/* Largura única para todas as abas (max-w-3xl no formulário): o conteúdo
   não pula ao trocar de aba. */
const tabContentCls = "mt-4 min-w-0 space-y-4 outline-none sm:mt-6 sm:space-y-6 lg:mt-0";
const sectionTitleCls = "text-base font-bold tracking-tight";

const cls =
  "mt-1 min-h-[48px] w-full min-w-0 rounded-2xl border border-border bg-background px-4 py-2.5 text-base outline-none sm:text-sm transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";
function F({
  label,
  hint,
  help,
  children,
}: {
  label: string;
  hint?: string;
  help?: { purpose: string; how: string };
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="inline-flex max-w-full items-center gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        {help && <HelpTip label={label} purpose={help.purpose} how={help.how} />}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">{hint}</span>
      )}
    </label>
  );
}
