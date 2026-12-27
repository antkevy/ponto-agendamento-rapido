import { supabaseAdmin } from "../integrations/supabase/client.server";
import { assertAal2IfMfaEnabled } from "./mfa-aal.server";

/**
 * Convite de funcionário para a agenda compartilhada.
 *
 * Sem envio de e-mail: se a pessoa ainda não tem conta, criamos o acesso com
 * uma senha temporária e devolvemos para o dono compartilhar. O vínculo fica
 * em team_members e o papel em user_security.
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

/** Senha temporária forte: 8+ caracteres com maiúscula, minúscula, número e símbolo. */
function tempPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const core = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${core}-Aa1!`;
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

  let invited = await findUserByEmail(email);
  let generatedPassword: string | null = null;
  if (!invited) {
    generatedPassword = tempPassword();
    const created = await supabaseAdmin.auth.admin.createUser({
      email,
      password: generatedPassword,
      email_confirm: true,
    });
    if (created.error || !created.data.user) {
      throw new TeamError(400, created.error?.message ?? "Não foi possível criar o acesso.");
    }
    invited = created.data.user;
  }

  if (invited.id === caller.id) {
    throw new TeamError(400, "Você já faz parte da equipe.");
  }

  const already = await restOne<{ user_id: string }>("team_members", {
    select: "user_id",
    professional_id: `eq.${professional.id}`,
    user_id: `eq.${invited.id}`,
  });
  if (already) {
    return jsonResponse({
      ok: true,
      alreadyMember: true,
      email,
      role,
      userId: invited.id,
      tempPassword: null,
    });
  }

  try {
    // Role por tenant (migração RBAC tenant): o papel vale só neste
    // estabelecimento. Sem a coluna ainda, cai para o vínculo simples.
    await rest(
      "team_members",
      {},
      {
        method: "POST",
        body: { professional_id: professional.id, user_id: invited.id, role },
        prefer: "return=minimal,resolution=ignore-duplicates",
      },
    );
  } catch {
    await rest(
      "team_members",
      {},
      {
        method: "POST",
        body: { professional_id: professional.id, user_id: invited.id },
        prefer: "return=minimal,resolution=ignore-duplicates",
      },
    );
  }
  // Não sobrescreve papel global existente (pode ser admin de outro
  // negócio); ele deixa de mandar no tenant após a migração.
  await rest(
    "user_security",
    {},
    {
      method: "POST",
      body: { user_id: invited.id, role },
      prefer: "return=minimal,resolution=ignore-duplicates",
    },
  );

  return jsonResponse({
    ok: true,
    alreadyMember: false,
    email,
    role,
    userId: invited.id,
    tempPassword: generatedPassword,
  });
}
