import { test, expect } from "@playwright/test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import {
  canRevealNewClientAccessCode,
  planDraftSchema,
  remainingAllowance,
} from "../src/lib/subscription-model";

const owner = "10000000-0000-4000-8000-000000000001";
const otherOwner = "10000000-0000-4000-8000-000000000002";
const pro = "20000000-0000-4000-8000-000000000001";
const otherPro = "20000000-0000-4000-8000-000000000002";
const plan = "30000000-0000-4000-8000-000000000001";
const service = "40000000-0000-4000-8000-000000000001";
const otherService = "40000000-0000-4000-8000-000000000002";
let db: PGlite;

test.beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('test.role',true),''),'admin') $$;
    CREATE FUNCTION public.normalize_booking_contact(text) RETURNS text LANGUAGE sql AS $$ SELECT CASE WHEN position('@' in $1)>0 THEN lower(trim($1)) ELSE regexp_replace($1,'[^0-9]','','g') END $$;
    CREATE FUNCTION public.check_contact_rate_limit(text,text,integer,interval) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE profissionais(id uuid PRIMARY KEY,user_id uuid, business_name text,slug text);
    CREATE TABLE planos(id uuid PRIMARY KEY,professional_id uuid,name text,description text,price_cents integer,periodicity text,is_active boolean,image_url text,stripe_price_id text);
    CREATE TABLE servicos(id uuid PRIMARY KEY,professional_id uuid,name text,is_active boolean);
    CREATE TABLE plano_servicos(plan_id uuid,servico_id uuid,quantidade integer, UNIQUE(plan_id,servico_id));
    CREATE TABLE clientes(id uuid PRIMARY KEY,professional_id uuid,name text,phone text,email text,access_code text);
    CREATE TABLE customer_subscriptions(id uuid PRIMARY KEY,client_id uuid,professional_id uuid,plan_id uuid,status text,usage_allowed boolean,current_period_start timestamptz,current_period_end timestamptz,cancel_at timestamptz,created_at timestamptz DEFAULT now(),contracted_allowances jsonb);
    CREATE TABLE subscription_periods(id uuid PRIMARY KEY,subscription_id uuid,period_start timestamptz,period_end timestamptz,allowances jsonb);
    CREATE TABLE subscription_usage(subscription_id uuid,period_id uuid,servico_id uuid,quantity integer);
    CREATE TABLE payment_transactions(id uuid PRIMARY KEY,subscription_id uuid,professional_id uuid,subscription_type text,provider text,status text,amount_cents integer,created_at timestamptz DEFAULT now());
    INSERT INTO profissionais VALUES ('${pro}','${owner}','Primeiro','primeiro'),('${otherPro}','${otherOwner}','Segundo','segundo');
    INSERT INTO servicos VALUES ('${service}','${pro}','Consulta',true),('${otherService}','${otherPro}','Outro',true);
    SELECT set_config('test.user','${owner}',false);
  `);
  await db.exec(readFileSync("docs/sql/stripe-subscription-ui.sql", "utf8"));
});
test.afterAll(async () => {
  await db.close();
});

async function save({
  id = plan,
  tenant = pro,
  serviceId = service,
  quantity = 2,
  price = 9900,
}: { id?: string; tenant?: string; serviceId?: string; quantity?: number; price?: number } = {}) {
  return db.query(
    `SELECT public.save_customer_plan($1::uuid,$2::uuid,'Plano','Benefícios',$3::integer,'monthly',true,NULL,$4::jsonb) AS id`,
    [id, tenant, price, JSON.stringify([{ servico_id: serviceId, quantidade: quantity }])],
  );
}

test("grava plano e quantidades na mesma transação", async () => {
  await save();
  const result = await db.query<{ quantidade: number }>(
    "SELECT quantidade FROM plano_servicos WHERE plan_id=$1",
    [plan],
  );
  expect(result.rows[0]?.quantidade).toBe(2);
});
test("rejeita serviços de outro estabelecimento sem alterar o plano", async () => {
  await expect(save({ serviceId: otherService, price: 12300 })).rejects.toThrow();
  const result = await db.query<{ price_cents: number }>(
    "SELECT price_cents FROM planos WHERE id=$1",
    [plan],
  );
  expect(result.rows[0]?.price_cents).toBe(9900);
});
test("um estabelecimento não pode criar planos no outro", async () => {
  await expect(
    save({ id: "30000000-0000-4000-8000-000000000003", tenant: otherPro, serviceId: otherService }),
  ).rejects.toThrow();
});
test("quantidades fracionárias não geram concessão de benefícios", async () => {
  await expect(save({ quantity: 1.5 })).rejects.toThrow();
  const result = await db.query<{ quantidade: number }>(
    "SELECT quantidade FROM plano_servicos WHERE plan_id=$1",
    [plan],
  );
  expect(result.rows[0]?.quantidade).toBe(2);
});
test("alterar preço invalida o Price antigo, sem alterar snapshots", async () => {
  await db.exec(`UPDATE planos SET stripe_price_id='price_old' WHERE id='${plan}';
    INSERT INTO clientes VALUES ('50000000-0000-4000-8000-000000000001','${pro}','Cliente','11999998888',NULL,'123456');
    INSERT INTO customer_subscriptions(id,client_id,professional_id,plan_id,status,usage_allowed,current_period_start,current_period_end,contracted_allowances)
    VALUES ('60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','${pro}','${plan}','active',true,now()-interval '1 day',now()+interval '29 days','{"${service}":2}');
    INSERT INTO subscription_periods VALUES ('70000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001',now()-interval '1 day',now()+interval '29 days','{"${service}":2}');
    INSERT INTO subscription_usage VALUES ('60000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','${service}',1);
  `);
  await save({ quantity: 5, price: 12000 });
  const result = await db.query<{ stripe_price_id: string | null }>(
    "SELECT stripe_price_id FROM planos WHERE id=$1",
    [plan],
  );
  expect(result.rows[0]?.stripe_price_id).toBeNull();
  const snapshot = await db.query<{ allowances: Record<string, number> }>(
    "SELECT allowances FROM subscription_periods",
  );
  expect(snapshot.rows[0]?.allowances[service]).toBe(2);
});
test("o cliente consulta apenas o contrato vinculado ao contato E ao código", async () => {
  const denied = await db.query<{ result: unknown[] }>(
    "SELECT client_subscription_dashboard('11999998888','000000') AS result",
  );
  expect(denied.rows[0]?.result).toEqual([]);
  const allowed = await db.query<{
    result: { periods: { benefits: { quantity: number; used: number; remaining: number }[] }[] }[];
  }>("SELECT client_subscription_dashboard('11999998888','123456') AS result");
  expect(allowed.rows[0]?.result[0]?.periods[0]?.benefits[0]).toMatchObject({
    quantity: 2,
    used: 1,
    remaining: 1,
  });
});
test("totais de pagamentos excluem a assinatura SaaS do Agendaí", async () => {
  await db.exec(`INSERT INTO payment_transactions VALUES
    ('80000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','${pro}','customer','stripe','confirmed',9900,now()),
    ('80000000-0000-4000-8000-000000000002',NULL,'${pro}','saas','asaas','confirmed',5000,now());`);
  const result = await db.query<{ result: { total: number; received_cents: number } }>(
    "SELECT owner_subscription_dashboard($1::uuid) AS result",
    [pro],
  );
  expect(result.rows[0]?.result).toMatchObject({ total: 1, received_cents: 9900 });
});
test("o painel não retorna assinantes de outro estabelecimento", async () => {
  await expect(
    db.query("SELECT owner_subscription_dashboard($1::uuid)", [otherPro]),
  ).rejects.toThrow();
});
test("o saldo apresentado nunca fica negativo", () => {
  expect(remainingAllowance(2, 3)).toBe(0);
  expect(remainingAllowance(2, 1)).toBe(1);
});
test("cliente novo recebe o código somente com pagamento confirmado e plano ativo", () => {
  expect(
    canRevealNewClientAccessCode({ newClient: true, paymentStatus: "paid", usageAllowed: true }),
  ).toBe(true);
  expect(
    canRevealNewClientAccessCode({
      newClient: true,
      paymentStatus: "no_payment_required",
      usageAllowed: true,
    }),
  ).toBe(true);
});

test("pagamento pendente ou plano inativo não revela o código", () => {
  expect(
    canRevealNewClientAccessCode({ newClient: true, paymentStatus: "unpaid", usageAllowed: true }),
  ).toBe(false);
  expect(
    canRevealNewClientAccessCode({ newClient: true, paymentStatus: "paid", usageAllowed: false }),
  ).toBe(false);
});

test("cliente existente nunca recebe o código apenas por concluir outro checkout", () => {
  expect(
    canRevealNewClientAccessCode({ newClient: false, paymentStatus: "paid", usageAllowed: true }),
  ).toBe(false);
});

test("o plano não aceita quantidades zero ou serviços repetidos", () => {
  const draft = {
    name: "Plano",
    description: null,
    price_cents: 9900,
    periodicity: "monthly",
    is_active: true,
    services: [{ servico_id: service, quantidade: 0 }],
  };
  expect(planDraftSchema.safeParse(draft).success).toBe(false);
  expect(
    planDraftSchema.safeParse({
      ...draft,
      services: [
        { servico_id: service, quantidade: 2 },
        { servico_id: service, quantidade: 3 },
      ],
    }).success,
  ).toBe(false);
});
