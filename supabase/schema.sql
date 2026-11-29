begin;

create table if not exists public.impact_runs (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  report jsonb not null,
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.impact_workflow_results (
  run_id text not null references public.impact_runs (id) on delete cascade,
  stage text not null check (stage in ('baseline', 'candidate', 'corrected')),
  invoice_pass boolean not null,
  vault_pass boolean not null,
  pass boolean not null check (pass = (invoice_pass and vault_pass)),
  primary key (run_id, stage)
);

alter table public.impact_runs enable row level security;
alter table public.impact_workflow_results enable row level security;

revoke all on public.impact_runs, public.impact_workflow_results from public, anon, authenticated;
grant select, insert, update on public.impact_runs to service_role;
grant select, insert on public.impact_workflow_results to service_role;

create or replace function public.publish_impact_run(
  p_run_id text,
  p_report jsonb,
  p_publish boolean default false
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  result_stage text;
  result_json jsonb;
begin
  if p_run_id is null or p_run_id !~ '^[0-9a-f]{64}$'
      or p_report is null
      or pg_catalog.jsonb_typeof(p_report) is distinct from 'object'
      or p_report -> 'schemaVersion' is distinct from '1'::jsonb
      or p_report -> 'deterministic' is distinct from 'true'::jsonb
      or pg_catalog.octet_length(p_report::text) > 262144
      or p_publish is null then
    raise exception 'Invalid impact report' using errcode = '22023';
  end if;

  foreach result_stage in array array['baseline', 'candidate', 'corrected'] loop
    result_json := p_report -> 'observations' -> result_stage;
    if pg_catalog.jsonb_typeof(result_json -> 'pass') is distinct from 'boolean'
        or pg_catalog.jsonb_typeof(result_json #> '{payment,pass}') is distinct from 'boolean'
        or pg_catalog.jsonb_typeof(result_json #> '{deposit,pass}') is distinct from 'boolean' then
      raise exception 'Missing verdicts for stage %', result_stage using errcode = '22023';
    end if;
  end loop;

  insert into public.impact_runs as existing (id, report, published)
  values (p_run_id, p_report, p_publish)
  on conflict (id) do update
    set published = existing.published or excluded.published
    where existing.report = excluded.report;

  if not found then
    raise exception 'Run ID already belongs to different evidence' using errcode = '23505';
  end if;

  foreach result_stage in array array['baseline', 'candidate', 'corrected'] loop
    result_json := p_report -> 'observations' -> result_stage;
    insert into public.impact_workflow_results (run_id, stage, invoice_pass, vault_pass, pass)
    values (
      p_run_id, result_stage, (result_json #>> '{payment,pass}')::boolean,
      (result_json #>> '{deposit,pass}')::boolean, (result_json ->> 'pass')::boolean
    )
    on conflict (run_id, stage) do nothing;
  end loop;

  return p_run_id;
end;
$$;

revoke all on function public.publish_impact_run(text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.publish_impact_run(text, jsonb, boolean) to service_role;

create or replace function public.get_impact_report(p_run_id text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select report from public.impact_runs where id = p_run_id and published;
$$;

revoke all on function public.get_impact_report(text) from public;
grant execute on function public.get_impact_report(text) to anon, authenticated, service_role;

commit;
