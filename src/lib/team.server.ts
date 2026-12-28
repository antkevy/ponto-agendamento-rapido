import { supabaseAdmin } from "../integrations/supabase/client.server";
import { assertAal2IfMfaEnabled } from "./mfa-aal.server";
import { inviteAcceptDecision, isValidInviteToken, TEAM_INVITE_TTL_MS } from "./team-invite.ts";

/**
 * Convite de funcionário para a agenda compartilhada — com consentimento.
 *
 * Convidar NÃO concede acesso nem cria conta/senha para terceiro: gera
 * convite pendente (team_invites, só o hash SHA-256 do token, 7 dias) e
 * devolve o link para o dono compartilhar. O vínculo em team_members só
 * nasce no aceite explícito da pessoa convidada, autenticada com o mesmo
 * e-mail do convite (POST /api/team/accept).
 *
 * Sem a migração 20261228020000 (tabela ausente) o convite falha fechado
 * com 503 — nunca volta ao comportamento antigo de conceder acesso direto.
 */

export class TeamError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new TeamError(500, "Serviço temporariamente indisponível.");
  return value;
}

async function rest<T>(
  table: string,
  params: Record<string, string> = {},
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T | null> {
  const key = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL(`${requireEnv("SUPABASE_URL").replace(/\/$/, "")}/rest/v1/${table}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      ...(init.prefer ? { prefer: init.prefer } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) throw new TeamError(500, "Não foi possível concluir a operação.");
  const text = await response.text();
  return text ? (JSON.parse(text) as T) : null;
}

async function restOne<T>(table: string, params: Record<string, string>): Promise<T | null> {
  const rows = await rest<T[]>(table, params);
  return rows?.[0] ?? null;
}

/** Procura a conta de login pelo e-mail (a API de admin não filtra por e-mail). */
async function findUserByEmail(email: string) {
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw new TeamError(500, "Não foi possível consultar os usuários.");
    const found = data.users.find((u) => (u.email ?? "").trim().toLowerCase() === email);
    if (found) return found;
    if (data.users.length < 100) return null;
  }
  return null;
}

function newInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hashInviteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function authenticatedUser(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new TeamError(401, "Entre na sua conta para continuar.");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new TeamError(401, "Sessão inválida. Entre novamente.");
  return { user: data.user, token };
}

export async function handleTeamInvite(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new TeamError(401, "Entre na sua conta para continuar.");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) throw new TeamError(401, "Sessão inválida. Entre novamente.");
  const caller = data.user;

  // Só o dono do estabelecimento convida (quem responde pela conta).
  const professional = await restOne<{ id: string }>("profissionais", {
    select: "id",
    user_id: `eq.${caller.id}`,
  });
  if (!professional) throw new TeamError(403, "Perfil do estabelecimento não encontrado.");

  const security = await restOne<{ role: string }>("user_security", {
    select: "role",
    user_id: `eq.${caller.id}`,
  });
  if (security?.role !== "admin") {
    throw new TeamError(403, "Apenas administradores podem convidar.");
  }

  // Convite concede acesso à agenda e pode devolver senha temporária:
  // quem tem MFA só convida com sessão AAL2 (senha roubada em AAL1 não
  // cria acesso para terceiro).
  await assertAal2IfMfaEnabled({
    token,
    userId: caller.id,
    makeError: (status, message) => new TeamError(status, message),
  });

  const body = (await request.json().catch(() => ({}))) as { email?: unknown; role?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = body.role === "editor" ? "editor" : "user";
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new TeamError(400, "Informe um e-mail válido.");
  }

  if (email === (caller.email ?? "").trim().toLowerCase()) {
    throw new TeamError(400, "Você já faz parte da equipe.");
  }

  // Já é membro? (só dá para saber se a conta já existe)
  const invited = await findUserByEmail(email);
  if (invited) {
    const already = await restOne<{ user_id: string }>("team_members", {
      select: "user_id",
      professional_id: `eq.${professional.id}`,
      user_id: `eq.${invited.id}`,
    });
    if (already) {
      return jsonResponse({
        ok: true,
        alreadyMember: true,
        pending: false,
        email,
        role,
        userId: invited.id,
        acceptPath: null,
        expiresAt: null,
        tempPassword: null,
      });
    }
  }

  const inviteToken = newInviteToken();
  const expiresAt = new Date(Date.now() + TEAM_INVITE_TTL_MS).toISOString();
  try {
    // Reconvite invalida o link anterior do mesmo e-mail neste negócio.
    await rest(
      "team_invites",
      {
        professional_id: `eq.${professional.id}`,
        email: `eq.${email}`,
        accepted_at: "is.null",
      },
      { method: "DELETE", prefer: "return=minimal" },
    );
    await rest(
      "team_invites",
      {},
      {
        method: "POST",
        body: {
          professional_id: professional.id,
          email,
          role,
          token_hash: await hashInviteToken(inviteToken),
          invited_by: caller.id,
          expires_at: expiresAt,
        },
        prefer: "return=minimal",
      },
    );
  } catch {
    // Tabela ausente (migração pendente) ou erro transitório: falha
    // fechada, nenhum acesso concedido sem consentimento.
    throw new TeamError(
      503,
      "Convites temporariamente indisponíveis. Tente novamente em instantes.",
    );
  }

  return jsonResponse({
    ok: true,
    alreadyMember: false,
    pending: true,
    email,
    role,
    userId: null,
    acceptPath: `/convite-equipe?token=${inviteToken}`,
    expiresAt,
    tempPassword: null,
  });
}

/**
 * POST /api/team/accept — aceite explícito do convite pela pessoa
 * convidada, autenticada com o mesmo e-mail. Só aqui team_members nasce.
 */
export async function handleTeamAccept(request: Request): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const { user } = await authenticatedUser(request);

  const body = (await request.json().catch(() => ({}))) as { token?: unknown };
  if (!isValidInviteToken(body.token)) {
    throw new TeamError(400, "Link de convite inválido. Peça um novo convite.");
  }

  const invite = await restOne<{
    id: string;
    professional_id: string;
    email: string;
    role: string;
    expires_at: string;
    accepted_at: string | null;
  }>("team_invites", {
    select: "id,professional_id,email,role,expires_at,accepted_at",
    token_hash: `eq.${await hashInviteToken(body.token)}`,
  }).catch(() => null);
  if (!invite) throw new TeamError(404, "Convite não encontrado. Peça um novo convite.");

  const decision = inviteAcceptDecision({
    acceptedAt: invite.accepted_at,
    expiresAt: invite.expires_at,
    inviteEmail: invite.email,
    userEmail: user.email,
    nowMs: Date.now(),
  });
  if (!decision.ok) {
    const message =
      decision.reason === "email_diferente"
        ? "Este convite foi feito para outro e-mail. Entre com o e-mail convidado para aceitar."
        : decision.reason === "ja_aceito"
          ? "Este convite já foi aceito."
          : "Este convite expirou. Peça um novo convite.";
    throw new TeamError(decision.reason === "email_diferente" ? 403 : 410, message);
  }

  const role = invite.role === "editor" ? "editor" : "user";
  try {
    // Role por tenant (migração RBAC tenant); sem a coluna, vínculo simples.
    await rest(
      "team_members",
      {},
      {
        method: "POST",
        body: { professional_id: invite.professional_id, user_id: user.id, role },
        prefer: "return=minimal,resolution=ignore-duplicates",
      },
    );
  } catch {
    await rest(
      "team_members",
      {},
      {
        method: "POST",
        body: { professional_id: invite.professional_id, user_id: user.id },
        prefer: "return=minimal,resolution=ignore-duplicates",
      },
    );
  }
  // Não sobrescreve papel global existente (pode ser admin de outro negócio).
  await rest(
    "user_security",
    {},
    {
      method: "POST",
      body: { user_id: user.id, role },
      prefer: "return=minimal,resolution=ignore-duplicates",
    },
  );

  // Consome o convite (CAS): segundo aceite do mesmo link não passa.
  const consumed = await rest<unknown[]>(
    "team_invites",
    { id: `eq.${invite.id}`, accepted_at: "is.null" },
    {
      method: "PATCH",
      prefer: "return=representation",
      body: { accepted_at: new Date().toISOString(), accepted_by: user.id },
    },
  );
  if (!Array.isArray(consumed) || consumed.length === 0) {
    throw new TeamError(410, "Este convite já foi aceito.");
  }

  const professional = await restOne<{ business_name: string }>("profissionais", {
    select: "business_name",
    id: `eq.${invite.professional_id}`,
  }).catch(() => null);
  return jsonResponse({
    ok: true,
    role,
    businessName: professional?.business_name ?? null,
  });
}
