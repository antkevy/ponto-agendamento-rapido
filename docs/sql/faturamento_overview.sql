-- ============================================================
-- faturamento_overview — visão de faturamento + medalhas
-- ============================================================
-- Problema: o app baixava até 10.000 linhas de agendamentos
-- concluídos (10 requisições de 1.000) e somava tudo no navegador
-- a cada visita ao painel/aba Faturamento.
--
-- Solução: UMA única varredura no banco (GROUP BY dia + janela),
-- respeitando RLS (security invoker).
--
-- Como aplicar: cole no Supabase → SQL Editor → Run.
-- O app continua funcionando SEM esta função (usa o fallback
-- paginado no cliente), mas fica muito mais rápido com ela.
-- ============================================================

-- Índice que elimina o sort repetido por página no fallback e acelera a RPC.
do $$
begin
  if not exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'agendamentos'
      and indexdef ~ 'professional_id.*status.*starts_at'
  ) then
    create index agendamentos_prof_status_starts_idx
      on public.agendamentos (professional_id, status, starts_at);
  end if;
end $$;

create or replace function public.faturamento_overview(
  p_professional_id uuid,
  p_timezone text default 'America/Sao_Paulo'
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with bounds as (
    select
      (now() at time zone p_timezone)::date as today,
      (now() at time zone p_timezone)::date - 6 as week_start,
      date_trunc('month', (now() at time zone p_timezone))::date as month_start
  ),
  completed as (
    select
      ((starts_at at time zone p_timezone)::date) as day,
      coalesce(service_snapshot_price_cents, 0)::bigint as cents
    from agendamentos
    where professional_id = p_professional_id
      and status = 'completed'
  ),
  by_day as (
    select day, sum(cents) as cents
    from completed
    group by day
  ),
  -- Acumulado cronológico: data em que cada medalha foi conquistada.
  medals as (
    select day, sum(cents) over (order by day) as running
    from by_day
  ),
  achieved as (
    select
      min(day) filter (where running >= 1000000)  as bronze,
      min(day) filter (where running >= 2500000)  as silver,
      min(day) filter (where running >= 5000000)  as gold,
      min(day) filter (where running >= 10000000) as emerald
    from medals
  ),
  totals as (
    select
      coalesce(sum(cents), 0) as total,
      coalesce(sum(cents) filter (where day >= b.week_start), 0) as week,
      coalesce(sum(cents) filter (where day >= b.month_start), 0) as month,
      coalesce(sum(cents) filter (where day = b.today), 0) as day
    from completed, bounds b
  ),
  today_count as (
    select count(*) as n
    from agendamentos a, bounds b
    where a.professional_id = p_professional_id
      and a.status <> 'cancelled'
      and (a.starts_at at time zone p_timezone)::date = b.today
  )
  select jsonb_build_object(
    'day', t.day,
    'week', t.week,
    'month', t.month,
    'total', t.total,
    'todayCount', c.n,
    'achievedOn', jsonb_build_object(
      '1000000',  case when x.bronze  is null then null else to_char(x.bronze,  'YYYY-MM-DD') end,
      '2500000',  case when x.silver  is null then null else to_char(x.silver,  'YYYY-MM-DD') end,
      '5000000',  case when x.gold    is null then null else to_char(x.gold,    'YYYY-MM-DD') end,
      '10000000', case when x.emerald is null then null else to_char(x.emerald, 'YYYY-MM-DD') end
    )
  )
  from totals t, achieved x, today_count c;
$$;

-- Quem pode executar (RLS continua valendo dentro da função).
grant execute on function public.faturamento_overview(uuid, text) to authenticated;
