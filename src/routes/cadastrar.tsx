import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { db } from "@/lib/db-tables";
import { AuthLayout, Field } from "./entrar";
import { slugify } from "@/lib/booking";
import { isStrongPassword, passwordStrengthHint } from "@/lib/password";
import { isLeakedPassword, LEAKED_PASSWORD_MESSAGE } from "@/lib/password-breach";
import { AuthCaptcha, authTurnstileSiteKey, captchaOptions } from "@/components/auth-captcha";
import { CAPTCHA_MESSAGE, signupOutcome } from "@/lib/auth-messages";
import { LEGAL_VERSION } from "@/components/legal-page";

export const Route = createFileRoute("/cadastrar")({
  head: () => ({
    meta: [
      { title: "Criar conta — Zodyn" },
      {
        name: "description",
        content:
          "Crie sua conta na Zodyn e comece a receber agendamentos online dos seus clientes em poucos minutos.",
      },
      { property: "og:title", content: "Criar conta na Zodyn" },
      {
        property: "og:description",
        content:
          "Crie sua página de agendamento online e receba marcações automáticas 24 horas por dia.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://zodyn.lovable.app/cadastrar" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://zodyn.lovable.app/cadastrar" }],
  }),
  component: SignUp,
});

const inputCls = "ui-field-input";

function SignUp() {
  const router = useRouter();
  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  // Validação na hora: erro sob o campo ao sair dele, some ao corrigir.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (field: string) => setTouched((t) => ({ ...t, [field]: true }));
  const errors = {
    businessName: !businessName.trim() ? "Informe o nome do seu negócio." : null,
    ownerName: !ownerName.trim() ? "Informe seu nome." : null,
    email: !email.trim()
      ? "Informe seu e-mail."
      : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
        ? "Informe um e-mail válido."
        : null,
    password: !password ? "Informe uma senha." : passwordStrengthHint(password),
  };
  const fieldError = (field: keyof typeof errors) =>
    touched[field] && errors[field] ? (
      <span role="alert" className="mt-1 block text-xs font-medium text-destructive">
        {errors[field]}
      </span>
    ) : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ businessName: true, ownerName: true, email: true, password: true });
    if (errors.businessName || errors.ownerName || errors.email || errors.password) return;
    if (!acceptedTerms)
      return toast.error("Aceite os Termos de Uso e a Política de Privacidade para continuar.");
    if (!isStrongPassword(password)) return;
    if (await isLeakedPassword(password)) return toast.error(LEAKED_PASSWORD_MESSAGE);
    if (authTurnstileSiteKey() && !captchaToken) return toast.error(CAPTCHA_MESSAGE);
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin + "/app",
          data: {
            full_name: ownerName,
            terms_accepted_at: new Date().toISOString(),
            terms_version: LEGAL_VERSION,
          },
          ...captchaOptions(captchaToken),
        },
      });
      // Sem enumeração (B-06): e-mail já cadastrado, usuário ofuscado
      // e cadastro aguardando confirmação recebem a MESMA mensagem.
      const outcome = signupOutcome({
        error,
        hasSession: !!data.session,
        identitiesCount: data.user?.identities?.length ?? null,
      });
      if (outcome.kind === "error") {
        toast.error(outcome.message);
        return;
      }
      if (outcome.kind === "check-email") {
        toast.success(outcome.message);
        router.navigate({ to: "/entrar" });
        return;
      }

      // Sessão ativa (confirmação de e-mail desligada no painel):
      // cria o perfil do negócio e segue para o onboarding.
      const user = data.user;
      if (!user) {
        toast.error("Não foi possível criar a conta. Tente novamente.");
        return;
      }
      const baseSlug = slugify(businessName) || "meu-negocio";
      let slug = baseSlug;
      let profileReady = false;
      for (let i = 0; i < 8; i++) {
        const { error: insErr } = await supabase.from(db.profissionais).insert({
          user_id: user.id,
          slug,
          business_name: businessName.trim(),
          owner_name: ownerName.trim() || null,
        });
        if (!insErr) {
          profileReady = true;
          break;
        }
        if (insErr.code === "23505") {
          slug = `${baseSlug}-${crypto.getRandomValues(new Uint32Array(1))[0] % 1000}`;
          continue;
        }
        break;
      }

      toast.success(
        profileReady
          ? "Conta criada! Bem-vindo à Zodyn."
          : "Conta criada! Configure seu negócio no primeiro acesso.",
      );
      void supabase
        .rpc("log_auth_event", { p_kind: "signup_success", p_contact: email.trim().toLowerCase() })
        .then(
          () => {},
          () => {},
        );
      router.navigate({ to: profileReady ? "/onboarding" : "/app" });
    } catch {
      toast.error("Não foi possível criar a conta. Tente novamente.");
    } finally {
      setLoading(false);
      // Token do Turnstile é de uso único: gera outro p/ próxima tentativa.
      setCaptchaToken(null);
      setCaptchaReset((n) => n + 1);
    }
  }

  return (
    <AuthLayout
      title="Comece grátis."
      accent="Em 2 minutos."
      subtitle="Crie sua conta e receba agendamentos online sem precisar responder mensagem por mensagem."
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Field label="Nome do seu negócio">
          <input
            required
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            onBlur={() => touch("businessName")}
            aria-invalid={touched.businessName && errors.businessName ? true : undefined}
            placeholder="Ex.: Barbearia do João"
            className={inputCls}
          />
          {fieldError("businessName")}
        </Field>
        <Field label="Seu nome">
          <input
            required
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            onBlur={() => touch("ownerName")}
            aria-invalid={touched.ownerName && errors.ownerName ? true : undefined}
            placeholder="Seu nome completo"
            className={inputCls}
          />
          {fieldError("ownerName")}
        </Field>
        <Field label="Email">
          <input
            type="email"
            required
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => touch("email")}
            aria-invalid={touched.email && errors.email ? true : undefined}
            placeholder="seu@email.com"
            className={inputCls}
          />
          {fieldError("email")}
        </Field>
        <Field label="Senha (8+ caracteres, maiúscula, minúscula, número e símbolo)">
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => touch("password")}
            aria-invalid={touched.password && errors.password ? true : undefined}
            placeholder="Ex.: Barbearia2026!"
            className={inputCls}
          />
          {fieldError("password")}
          {!touched.password && password && errors.password && (
            <span className="mt-1 block text-xs text-muted-foreground">{errors.password}</span>
          )}
          {password && !errors.password && (
            <span className="mt-1 block text-xs font-medium text-emerald-600 dark:text-emerald-400">
              Senha atende aos requisitos.
            </span>
          )}
        </Field>
        <label className="flex items-start gap-3 text-sm text-muted-foreground">
          <input
            type="checkbox"
            required
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]"
          />
          <span>
            Li e aceito os{" "}
            <a href="/termos" target="_blank" rel="noreferrer" className="ui-link font-semibold">
              Termos de Uso
            </a>{" "}
            e a{" "}
            <a
              href="/privacidade"
              target="_blank"
              rel="noreferrer"
              className="ui-link font-semibold"
            >
              Política de Privacidade
            </a>
            .
          </span>
        </label>
        <AuthCaptcha onToken={setCaptchaToken} resetKey={captchaReset} />
        <button
          type="submit"
          disabled={loading}
          className="ui-ripple ui-btn-primary w-full inline-flex items-center justify-center gap-2 min-h-[56px] px-6 rounded-2xl font-semibold transition-all disabled:opacity-60"
        >
          {loading ? "Criando..." : "Criar minha conta"}
        </button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground text-center">
        Já tem conta?{" "}
        <Link to="/entrar" className="ui-link">
          Entrar
        </Link>
      </p>
    </AuthLayout>
  );
}
