begin;

create table if not exists public.diffbound_jobs (
  id uuid primary key default gen_random_uuid(),
  fixture jsonb not null,
  state text not null default 'queued' check (state in ('queued', 'running', 'complete', 'failed')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  report_id text references public.impact_runs(id)
);

alter table public.diffbound_jobs enable row level security;
revoke all on public.diffbound_jobs from public, anon, authenticated;

create or replace function public.queue_diffbound_replay(
  p_amount integer, p_due integer, p_old_fee integer, p_new_fee integer, p_accounting text, p_compute integer
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  job uuid;
begin
  if p_amount is null or p_amount not between 1 and 100000000
    or p_due is null or p_due not between 1 and 100000000
    or p_old_fee is null or p_old_fee not between 0 and 10000
    or p_new_fee is null or p_new_fee not between 0 and 10000
    or p_accounting is null or p_accounting not in ('gross', 'net')
    or p_compute is null or p_compute not between 0 and 100000 then
    raise exception 'Invalid replay inputs' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(93517414);
  if (select count(*) from public.diffbound_jobs where created_at > now() - interval '5 minutes') >= 12
    or (select count(*) from public.diffbound_jobs where state = 'queued'
      and created_at > now() - interval '30 minutes') >= 24 then
    raise exception 'Replay queue is busy' using errcode = 'P0001';
  end if;

  insert into public.diffbound_jobs(fixture) values (
    pg_catalog.jsonb_build_object(
      'id', 'token-2022-transfer-fee', 'decimals', 2, 'transfer', p_amount::text,
      'invoiceDue', p_due::text, 'supply', (3 * p_amount)::text, 'maxFee', p_amount::text,
      'baselineBps', p_old_fee, 'candidateBps', p_new_fee,
      'accounting', p_accounting, 'maxComputeIncrease', p_compute
    )
  ) returning id into job;
  return job;
end;
$$;

create or replace function public.diffbound_replay_status(p_job uuid) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'state', case
      when state = 'queued' and created_at < now() - interval '30 minutes' then 'failed'
      when state = 'running' and started_at < now() - interval '5 minutes' then 'failed'
      else state end,
    'reportId', report_id
  )
  from public.diffbound_jobs
  where id = p_job;
$$;

create or replace function public.claim_diffbound_replay() returns jsonb
language sql
security definer
set search_path = ''
as $$
  with next_job as (
    select id from public.diffbound_jobs
    where state = 'queued' and created_at > now() - interval '30 minutes'
    order by created_at limit 1 for update skip locked
  )
  update public.diffbound_jobs as job set state = 'running', started_at = now()
  from next_job where job.id = next_job.id
  returning pg_catalog.jsonb_build_object('id', job.id, 'fixture', job.fixture);
$$;

create or replace function public.finish_diffbound_replay(p_job uuid, p_report text) returns boolean
language sql
security definer
set search_path = ''
as $$
  with updated as (
    update public.diffbound_jobs
    set state = case when p_report is null then 'failed' else 'complete' end, report_id = p_report
    where id = p_job and state = 'running'
      and (p_report is null or exists (select from public.impact_runs where id = p_report and published))
    returning id
  )
  select exists(select from updated);
$$;

revoke all on function public.queue_diffbound_replay(integer,integer,integer,integer,text,integer),
  public.diffbound_replay_status(uuid), public.claim_diffbound_replay(),
  public.finish_diffbound_replay(uuid,text) from public, anon, authenticated;
grant execute on function public.queue_diffbound_replay(integer,integer,integer,integer,text,integer),
  public.diffbound_replay_status(uuid) to anon, authenticated;
grant execute on function public.claim_diffbound_replay(), public.finish_diffbound_replay(uuid,text) to service_role;

commit;
