create extension if not exists pgcrypto with schema extensions;

create table if not exists public.budget_sync_codes (
  sync_id uuid primary key,
  token_hash bytea not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.budget_sync_codes enable row level security;
revoke all on table public.budget_sync_codes from anon, authenticated;

create or replace function public.create_budget_sync(
  p_sync_id uuid,
  p_token text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if p_sync_id is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid sync code' using errcode = '22023';
  end if;
  if jsonb_typeof(p_data->'profiles') is distinct from 'object'
    or not ((p_data->'profiles') ? 'casa')
    or not ((p_data->'profiles') ? 'pessoal') then
    raise exception 'Invalid budget data' using errcode = '22023';
  end if;

  insert into public.budget_sync_codes (sync_id, token_hash, data)
  values (p_sync_id, extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), p_data);
end;
$$;

create or replace function public.load_budget_sync(
  p_sync_id uuid,
  p_token text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  budget_data jsonb;
begin
  if p_sync_id is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid sync code' using errcode = '22023';
  end if;

  select data into budget_data
  from public.budget_sync_codes
  where sync_id = p_sync_id
    and token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256');

  if not found then
    raise exception 'Invalid sync code' using errcode = '28000';
  end if;
  return budget_data;
end;
$$;

create or replace function public.save_budget_sync(
  p_sync_id uuid,
  p_token text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if p_sync_id is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid sync code' using errcode = '22023';
  end if;
  if jsonb_typeof(p_data->'profiles') is distinct from 'object'
    or not ((p_data->'profiles') ? 'casa')
    or not ((p_data->'profiles') ? 'pessoal') then
    raise exception 'Invalid budget data' using errcode = '22023';
  end if;

  update public.budget_sync_codes
  set data = p_data, updated_at = now()
  where sync_id = p_sync_id
    and token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256');

  if not found then
    raise exception 'Invalid sync code' using errcode = '28000';
  end if;
end;
$$;

revoke all on function public.create_budget_sync(uuid, text, jsonb) from public;
revoke all on function public.load_budget_sync(uuid, text) from public;
revoke all on function public.save_budget_sync(uuid, text, jsonb) from public;
grant execute on function public.create_budget_sync(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.load_budget_sync(uuid, text) to anon, authenticated;
grant execute on function public.save_budget_sync(uuid, text, jsonb) to anon, authenticated;
