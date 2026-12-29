import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  ArrowRight,
  Lock,
  Mail,
  ShieldCheck,
  CalendarCheck2,
  Headphones,
  Quote,
} from "lucide-react";
import { UIButton, UICard, UIInput, UIPasswordInput, UITitle } from "@/components/ui-kit";
import { isStrongPassword, passwordStrengthHint } from "@/lib/password";
import { isLeakedPassword, LEAKED_PASSWORD_MESSAGE } from "@/lib/password-breach";
import { fetchIsPlatformAdmin } from "@/lib/platform-admin-api";
import { AuthCaptcha, authTurnstileSiteKey, captchaOptions } from "@/components/auth-captcha";
import { CAPTCHA_MESSAGE, classifyAuthError, resetOutcome } from "@/lib/auth-messages";
import { readRememberPreference, saveRememberPreference } from "@/lib/auth-storage";

export const Route = createFileRoute("/entrar")({
  head: () => ({
    meta: [
      { title: "Entrar — Zodyn" },
      {
        name: "description",
        content:
          "Acesse seu painel Zodyn para gerenciar seus agendamentos, serviços, equipe e horários de atendimento com facilidade.",
      },
      { property: "og:title", content: "Entrar na Zodyn" },
      {
        property: "og:description",
        content:
          "Acesse seu painel Zodyn e gerencie agendamentos, serviços e horários em um só lugar.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://zodyn.lovable.app/entrar" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://zodyn.lovable.app/entrar" }],
  }),
  component: SignIn,
});

function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"signin" | "mfa" | "reset">("signin");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaFactorId, setMfaFactorId] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  // Validação na hora: erro sob o campo depois de sair dele (ou tentar
  // enviar), some ao corrigir. Toast continua só para erro do servidor.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (field: string) => setTouched((t) => ({ ...t, [field]: true }));
  const emailError = !email.trim()
    ? "Informe seu e-mail."
    : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
      ? "Informe um e-mail válido."
      : null;
  const passwordError = !password ? "Informe sua senha." : null;
  const mfaError = mfaCode.length !== 6 ? "Digite o código de 6 dígitos do autenticador." : null;
  const newPasswordError = passwordStrengthHint(newPassword);
  const confirmPasswordError =
    confirmPassword && confirmPassword !== newPassword ? "As senhas não coincidem." : null;

  // Preferência salva de "lembrar de mim" (só no cliente, pós-hidratação).
  useEffect(() => {
    setRemember(readRememberPreference());
  }, []);

  useEffect(() => {
    const { data: subscription } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        sessionStorage.setItem("agendai_recovering", "1");
        setMode("reset");
      }
    });
    // Convite (type=invite) não dispara PASSWORD_RECOVERY, só SIGNED_IN:
    // sem isto, quem clica no link do convite cai logado sem nunca criar
    // senha. O script de boot no __root já marca agendai_recovering e
    // redireciona da raiz para cá preservando o hash; a leitura do hash
    // aqui cobre o link que já chega direto em /entrar.
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const linkType = hashParams.get("type");
    if ((linkType === "invite" || linkType === "recovery") && hashParams.get("access_token")) {
      sessionStorage.setItem("agendai_recovering", "1");
    }
    if (sessionStorage.getItem("agendai_recovering") === "1") {
      setMode("reset");
    }
    return () => subscription.subscription.unsubscribe();
  }, []);

  // Retoma a etapa do MFA se a aba foi recarregada/descartada no meio do login:
  // a sessão aal1 continua válida, só falta o código (reenviado pelo autofill).
  useEffect(() => {
    let active = true;
    void (async () => {
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!active || aal?.nextLevel !== "aal2" || aal.currentLevel === "aal2") return;
      const { data: list } = await supabase.auth.mfa.listFactors();
      const factor = list?.all.find((f) => f.factor_type === "totp" && f.status === "verified");
      if (active && factor) {
        setMfaFactorId(factor.id);
        setMode("mfa");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  function finishReset() {
    sessionStorage.removeItem("agendai_recovering");
    setMode("signin");
  }

  async function onResetPassword(e: React.FormEvent) {
    e.preventDefault();
    touch("newPassword");
    touch("confirmPassword");
    if (!isStrongPassword(newPassword)) return;
    if (newPassword !== confirmPassword) return;
    if (await isLeakedPassword(newPassword)) return toast.error(LEAKED_PASSWORD_MESSAGE);

    setResetLoading(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setResetLoading(false);

    if (error) {
      if (error.code === "same_password") {
        return toast.error("Escolha uma senha diferente da atual.");
      }
      if (error.code === "current_password_required" || error.code === "current_password_invalid") {
        return toast.error("A senha atual não foi aceita. Volte ao login e tente novamente.");
      }
      if (error.code === "weak_password") {
        return toast.error("A senha não atende aos requisitos de segurança do serviço.");
      }
      if (error.code === "reauthentication_needed") {
        return toast.error(
          "É necessário confirmar sua identidade. Use “Esqueci minha senha” para receber o link.",
        );
      }
      return toast.error(error.message || "Não foi possível atualizar a senha. Tente novamente.");
    }

    // Garante o registro da troca mesmo se o trigger de auth.users não estiver ativo.
    void supabase.rpc("touch_password_change").then(
      () => {},
      () => {},
    );

    await supabase.auth.signOut();
    finishReset();
    setNewPassword("");
    setConfirmPassword("");
    toast.success("Senha atualizada! Faça login com a nova senha.");
  }

  async function handlePostLogin(user: { id: string; email?: string }) {
    const { data: aal, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError) {
      toast.error("Não foi possível verificar a autenticação. Tente novamente.");
      return;
    }
    // nextLevel continua "aal2" depois da verificação; só exigimos o MFA
    // enquanto a sessão atual ainda não foi elevada.
    if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      const { data: list } = await supabase.auth.mfa.listFactors();
      const factor = list?.all.find((f) => f.factor_type === "totp" && f.status === "verified");
      if (factor) {
        setMfaFactorId(factor.id);
        setMode("mfa");
        return;
      }
      toast.error("Autenticação em dois fatores não está configurada corretamente.");
      return;
    }
    void supabase
      .rpc("log_auth_event", {
        p_kind: "login_success",
        p_contact: (user.email ?? "").toLowerCase(),
      })
      .then(
        () => {},
        () => {},
      );
    toast.success("Bem-vindo de volta!");
    // Admin da plataforma sem negócio próprio não vai para o onboarding:
    // cai direto no /admin. Com negócio (ou usuário comum), painel normal.
    // Qualquer erro na checagem mantém o comportamento atual (/app).
    try {
      const { data: proRows, error: proError } = await supabase.rpc("get_my_professional");
      const hasBusiness = !proError && Array.isArray(proRows) && proRows.length > 0;
      if (!hasBusiness && !proError && (await fetchIsPlatformAdmin())) {
        router.navigate({ to: "/admin" });
        return;
      }
    } catch {
      // segue para o painel
    }
    router.navigate({ to: "/app" });
  }

  async function onMfaSubmit(e: React.FormEvent) {
    e.preventDefault();
    touch("mfaCode");
    if (mfaError) return;
    setMfaLoading(true);
    const { data: challenge, error: chalErr } = await supabase.auth.mfa.challenge({
      factorId: mfaFactorId,
    });
    if (chalErr) {
      setMfaLoading(false);
      void supabase
        .rpc("log_auth_event", { p_kind: "mfa_failed", p_contact: email.trim().toLowerCase() })
        .then(
          () => {},
          () => {},
        );
      return toast.error("Falha ao iniciar a verificação. Tente novamente.");
    }
    const { error } = await supabase.auth.mfa.verify({
      factorId: mfaFactorId,
      challengeId: challenge.id,
      code: mfaCode.trim(),
    });
    setMfaLoading(false);
    if (error) {
      void supabase
        .rpc("log_auth_event", { p_kind: "mfa_failed", p_contact: email.trim().toLowerCase() })
        .then(
          () => {},
          () => {},
        );
      return toast.error("Código inválido. Confira os 6 dígitos e tente de novo.");
    }
    void supabase
      .rpc("log_auth_event", { p_kind: "mfa_success", p_contact: email.trim().toLowerCase() })
      .then(
        () => {},
        () => {},
      );
    const { data: userData } = await supabase.auth.getUser();
    if (userData?.user) return handlePostLogin(userData.user);
    toast.success("Bem-vindo de volta!");
    router.navigate({ to: "/app" });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    touch("email");
    touch("password");
    if (emailError || passwordError) return;
    if (authTurnstileSiteKey() && !captchaToken) return toast.error(CAPTCHA_MESSAGE);
    // Preferência antes do signIn: o storage da sessão lê daqui.
    saveRememberPreference(remember);
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: captchaOptions(captchaToken),
    });
    setLoading(false);
    setCaptchaToken(null);
    setCaptchaReset((n) => n + 1);
    if (error) {
      void supabase.rpc("log_login_failed", { p_contact: email.trim().toLowerCase() }).then(
        () => {},
        () => {},
      );
      const kind = classifyAuthError(error);
      if (kind === "captcha") return toast.error(CAPTCHA_MESSAGE);
      if (kind === "rate-limit") {
        return toast.error("Muitas tentativas. Aguarde alguns minutos e tente de novo.");
      }
      return toast.error("Email ou senha inválidos.");
    }
    if (data.user) await handlePostLogin(data.user);
  }

  async function onForgot() {
    touch("email");
    if (emailError) return;
    if (authTurnstileSiteKey() && !captchaToken) return toast.error(CAPTCHA_MESSAGE);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/entrar`,
      ...captchaOptions(captchaToken),
    });
    setCaptchaToken(null);
    setCaptchaReset((n) => n + 1);
    // Mesma resposta exista ou não a conta (sem enumeração).
    const outcome = resetOutcome(error);
    if (outcome.kind === "error") return toast.error(outcome.message);
    toast.success(outcome.message);
  }

  return (
    <AuthLayout
      title="Bem-vindo de volta."
      accent="Entre e continue."
      subtitle="Acesse seu painel para gerenciar agendamentos, serviços e horários."
    >
      {mode === "mfa" ? (
        <form onSubmit={onMfaSubmit} noValidate className="space-y-3">
          <p className="text-sm text-muted-foreground leading-relaxed">
            Sua conta está protegida com autenticação em dois fatores. Digite o código de 6 dígitos
            gerado pelo seu app autenticador.
          </p>
          <UIInput
            label="Código de verificação"
            icon={Lock}
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            onBlur={() => touch("mfaCode")}
            error={touched.mfaCode ? mfaError : null}
            placeholder="000000"
          />
          <UIButton type="submit" size="lg" fullWidth disabled={mfaLoading}>
            {mfaLoading ? "Verificando..." : "Entrar com código"}
          </UIButton>
          <button
            type="button"
            onClick={finishReset}
            className="ui-link text-sm w-full text-center"
          >
            Voltar ao login
          </button>
        </form>
      ) : mode === "reset" ? (
        <form onSubmit={onResetPassword} noValidate className="space-y-3">
          <p className="text-sm text-muted-foreground leading-relaxed">
            Defina uma nova senha forte para continuar.
          </p>
          <UIPasswordInput
            label="Nova senha"
            icon={Lock}
            required
            minLength={8}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            onBlur={() => touch("newPassword")}
            error={
              newPassword ? newPasswordError : touched.newPassword ? "Informe a nova senha." : null
            }
            placeholder="Mínimo de 8 caracteres, com letras e números"
          />
          <UIPasswordInput
            label="Confirmar nova senha"
            icon={Lock}
            required
            minLength={8}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            onBlur={() => touch("confirmPassword")}
            error={touched.confirmPassword ? confirmPasswordError : null}
            placeholder="Repita a nova senha"
          />
          <UIButton type="submit" size="lg" fullWidth disabled={resetLoading}>
            {resetLoading ? "Salvando..." : "Salvar nova senha"}
          </UIButton>
          <button
            type="button"
            onClick={() => {
              void supabase.auth.signOut().then(finishReset);
            }}
            className="ui-link text-sm w-full text-center"
          >
            Voltar ao login
          </button>
        </form>
      ) : (
        <>
          <form onSubmit={onSubmit} noValidate className="space-y-3">
            <UIInput
              label="E-mail"
              icon={Mail}
              type="email"
              required
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => touch("email")}
              error={touched.email ? emailError : null}
              placeholder="seu@email.com"
            />
            <UIPasswordInput
              label="Senha"
              icon={Lock}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onBlur={() => touch("password")}
              error={touched.password ? passwordError : null}
              placeholder="Sua senha"
            />

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <label className="inline-flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-4 w-4 rounded-[5px] accent-[var(--btn-color)]"
                />
                Lembrar de mim
              </label>
              <button type="button" onClick={onForgot} className="ui-link text-sm">
                Esqueci minha senha
              </button>
            </div>

            <AuthCaptcha onToken={setCaptchaToken} resetKey={captchaReset} />

            <UIButton type="submit" size="lg" fullWidth disabled={loading}>
              {loading ? (
                "Entrando..."
              ) : (
                <>
                  Entrar <ArrowRight className="h-5 w-5" />
                </>
              )}
            </UIButton>
          </form>

          <p className="mt-4 text-sm text-muted-foreground text-center">
            Ainda não possui conta?{" "}
            <Link to="/cadastrar" className="ui-link">
              Cadastre-se gratuitamente
            </Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}

const BENEFITS = [
  { icon: ShieldCheck, label: "14 dias grátis" },
  { icon: CalendarCheck2, label: "Cancele quando quiser" },
  { icon: Headphones, label: "Suporte em português" },
];

const AUTH_HEADLINE = "Seu tempo é importante. Com a Zodyn, sua agenda se organiza sozinha.";
const AUTH_COPY =
  "Receba agendamentos online 24h por dia, com confirmação automática e lembretes para seus clientes.";

type Testimonial = {
  name: string;
  role: string;
  text: string;
  initials: string;
};

const TESTIMONIALS: Testimonial[] = [
  {
    name: "Mariana Souza",
    role: "Salão de beleza",
    text: "Desde que comecei a usar a Zodyn, não perco mais agendamento. Minha agenda se organiza sozinha e as clientes adoram escolher o horário online.",
    initials: "MS",
  },
  {
    name: "Carlos Andrade",
    role: "Barbearia",
    text: "O cliente confirma o horário e pronto: sem ligação, sem mensagem ida e volta. Já recomendo para todos os amigos do ramo.",
    initials: "CA",
  },
  {
    name: "Fernanda Lima",
    role: "Estúdio de estética",
    text: "A página de agendamento é linda e funciona de qualquer celular. Ganhei profissionalismo e um monte de tempo livre.",
    initials: "FL",
  },
];

function TestimonialQuote() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => setActive((p) => (p + 1) % TESTIMONIALS.length), 6000);
    return () => clearInterval(id);
  }, [paused]);
  const t = TESTIMONIALS[active];
  return (
    <div
      className="text-white"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
    >
      <Quote className="h-8 w-8 text-white/40" aria-hidden="true" />
      <div id="depoimento-painel" role="tabpanel" aria-labelledby={`depoimento-tab-${active}`}>
        <p
          key={active}
          className="mt-3 text-base leading-relaxed text-white/90 min-h-[84px] animate-fade-in-up"
        >
          “{t.text}”
        </p>
        <div className="mt-4 flex items-center gap-3">
          <span className="h-10 w-10 rounded-full grid place-items-center bg-white/15 border border-white/25 text-sm font-bold">
            {t.initials}
          </span>
          <div>
            <p className="font-semibold">{t.name}</p>
            <p className="text-xs text-white/60">{t.role}</p>
          </div>
        </div>
      </div>
      <div className="mt-4 flex gap-1.5" role="tablist" aria-label="Depoimentos">
        {TESTIMONIALS.map((item, i) => (
          <button
            key={i}
            id={`depoimento-tab-${i}`}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-controls="depoimento-painel"
            onClick={() => setActive(i)}
            aria-label={`Ver depoimento de ${item.name}`}
            className={`h-11 min-w-[44px] grid place-items-center rounded-full transition-all ${i === active ? "bg-white" : "bg-white/40 hover:bg-white/70"}`}
          >
            <span
              className={`block rounded-full transition-all ${i === active ? "w-6 h-1.5" : "w-1.5 h-1.5"}`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export function AuthLayout({
  title,
  accent,
  subtitle,
  children,
}: {
  title: string;
  accent?: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[#FAF6F5] dark:bg-[#0B0B0D] lg:grid lg:grid-cols-2">
      {/* Painel visual (desktop) */}
      <aside className="relative hidden lg:block overflow-hidden bg-gradient-to-br from-[#8F1034] via-[#7F0D2D] to-[#4E0619] dark:from-[#5D0820] dark:via-[#460517] dark:to-[#16040B]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 h-56 w-56 opacity-40"
          style={{
            backgroundImage: "radial-gradient(#F9B8C8 1.4px, transparent 1.4px)",
            backgroundSize: "14px 14px",
            maskImage: "radial-gradient(circle, black 25%, transparent 72%)",
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-[#C2254A]/40 blur-2xl"
        />
        <div className="relative z-10 h-full flex flex-col justify-between gap-10 p-10 xl:p-14">
          <img
            src="/zodyn-logo-pronta.svg?v=pb"
            alt="Zodyn"
            className="h-10 w-auto object-contain invert"
          />

          <div className="space-y-8">
            <div>
              <h2 className="text-4xl xl:text-5xl font-black tracking-tight text-white leading-[1.08]">
                {AUTH_HEADLINE}
              </h2>
              <p className="mt-4 text-white/80 leading-relaxed max-w-md">{AUTH_COPY}</p>
            </div>

            <ul className="flex flex-wrap gap-3">
              {BENEFITS.map((b) => (
                <li
                  key={b.label}
                  className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 backdrop-blur px-3.5 py-1.5 text-sm text-white"
                >
                  <b.icon className="h-4 w-4" />
                  {b.label}
                </li>
              ))}
            </ul>

            <TestimonialQuote />
          </div>
        </div>
      </aside>

      {/* Coluna do formulário */}
      <div className="relative min-h-screen lg:min-h-0 flex flex-col overflow-x-clip">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 top-16 h-80 w-80 rounded-full bg-[#F7E3E9]/80 dark:bg-white/5"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-40 bottom-0 h-72 w-72 rounded-full bg-[#F9ECEF] dark:bg-white/5"
        />
        <header className="relative max-w-6xl w-full mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          <div className="lg:hidden">
            <BrandLogo />
          </div>
          <div className="hidden lg:block" aria-hidden="true" />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              to="/"
              className="text-sm text-muted-foreground hover:text-foreground transition-colors max-sm:hidden"
            >
              Voltar ao início
            </Link>
          </div>
        </header>

        <main className="relative z-10 flex-1 grid place-items-center px-4 sm:px-8 pt-2 pb-10">
          <div className="w-full max-w-md">
            <UICard className="relative z-10 animate-ui-scale-in rounded-[1.75rem] bg-white p-6 shadow-[0_24px_50px_-24px_rgba(110,11,40,0.4)] ring-1 ring-[#8E1837]/10 dark:bg-[#17171A] dark:ring-white/10 sm:p-8">
              <UITitle size="lg" accent={accent}>
                {title}
              </UITitle>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{subtitle}</p>
              <div className="mt-4">{children}</div>
            </UICard>

            <ul className="relative z-0 mt-5 grid grid-cols-3 gap-2 text-center lg:hidden">
              {BENEFITS.map((b, i) => (
                <li
                  key={b.label}
                  className="ui-stagger flex flex-col items-center gap-1"
                  style={{ ["--i" as string]: i + 1 }}
                >
                  <span className="ui-icon-bubble h-9 w-9 grid place-items-center rounded-xl">
                    <b.icon className="h-4 w-4" />
                  </span>
                  <span className="text-[11px] sm:text-xs text-muted-foreground leading-tight">
                    {b.label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </main>
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold text-foreground mb-2">{label}</span>
      {children}
    </label>
  );
}
