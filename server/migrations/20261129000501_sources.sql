-- The source registry (design §5.2, R8): retailers, their explicit sales
-- regions, and the store sources the pipeline may run against. §5.2's named
-- columns govern store_sources: run_mode (the kernel's source_mode
-- vocabulary; §5.1's capability columns are enforced where they are used,
-- not here), public_visibility (the kill switch), certification_state
-- (certification and run mode are separate, design §5.1), and version
-- (§5.1: bumped by trigger). public_visibility and certification_state are
-- text + CHECK, never enums (the household_members.role precedent; the
-- enum-equality lint would force a frozen-kernel edit).
--
-- store_certifications: the signed certification history (design §4.2),
-- append-only (§5.4 item 8): a certification is an event, never a mutable
-- state — certification_state on the source is the projection.
--
-- source_state_events: the audited state-change ledger. The AFTER UPDATE
-- trigger on the two state columns writes the rows itself, with the actor
-- read from the session (rumaq.user_id / rumaq.actor_role, the R4b GUCs) —
-- the audited visibility action cannot be forgotten, and it cannot happen
-- without an actor: the trigger raises when the session names none (the
-- audit_events precedent). seq is assigned as max(seq)+1 under the parent
-- row's lock: the trigger is this ledger's only writer and rides the
-- UPDATE's lock, so concurrent changes of one source serialize (plan-R8
-- Decided reading 4 — no parent counter; the run_events counter exists for
-- client-driven appends, and there are none here).
create table app.retailers (
  id         uuid primary key,
  slug       text not null check (slug <> ''),
  name       text not null check (name <> ''),
  created_at timestamptz not null default now(),
  unique (slug)
);

create table app.retailer_regions (
  id          uuid primary key,
  retailer_id uuid not null references app.retailers (id),
  code        text not null check (code <> ''),
  name        text not null check (name <> ''),
  created_at  timestamptz not null default now(),
  unique (retailer_id, code)
);

create table app.store_sources (
  id                  uuid primary key,
  retailer_id         uuid not null references app.retailers (id),
  region_id           uuid references app.retailer_regions (id),
  store_code          text not null check (store_code <> ''),
  name                text not null check (name <> ''),
  plugin_slug         text not null check (plugin_slug <> ''),
  run_mode            app.source_mode not null,
  public_visibility   text not null check (public_visibility in ('public', 'hidden')),
  certification_state text not null check (certification_state in ('uncertified', 'certified', 'recertification_required')),
  version             int not null default 1,
  created_at          timestamptz not null default now(),
  unique (retailer_id, store_code)
);

create table app.store_certifications (
  id              uuid primary key,
  store_source_id uuid not null references app.store_sources (id),
  certified_by    uuid not null,
  scope           text not null check (scope <> ''),
  created_at      timestamptz not null default now()
);

create table app.source_state_events (
  store_source_id uuid not null references app.store_sources (id),
  seq             int not null check (seq >= 1),
  changed_column  text not null check (changed_column in ('run_mode', 'public_visibility')),
  old_value       text not null,
  new_value       text not null,
  actor_user_id   uuid,
  actor_role      text,
  recorded_at     timestamptz not null default now(),
  primary key (store_source_id, seq)
);

create function app.store_sources_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.retailer_id is distinct from old.retailer_id
      or new.region_id is distinct from old.region_id
      or new.store_code is distinct from old.store_code
      or new.plugin_slug is distinct from old.plugin_slug
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.store_sources identity is immutable (source %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger store_sources_guard
  before update on app.store_sources
  for each row execute function app.store_sources_guard();

create function app.store_sources_state_events() returns trigger
  language plpgsql
as $$
declare
  v_actor uuid := nullif(current_setting('rumaq.user_id', true), '')::uuid;
  v_role  text := nullif(current_setting('rumaq.actor_role', true), '');
  v_seq   int;
begin
  if v_actor is null then
    raise exception 'a store source state change requires an actor (rumaq.user_id unset)'
      using errcode = '42501';
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq
  from app.source_state_events where store_source_id = new.id;
  if new.run_mode is distinct from old.run_mode then
    insert into app.source_state_events
      (store_source_id, seq, changed_column, old_value, new_value, actor_user_id, actor_role)
    values (new.id, v_seq, 'run_mode', old.run_mode::text, new.run_mode::text, v_actor, v_role);
    v_seq := v_seq + 1;
  end if;
  if new.public_visibility is distinct from old.public_visibility then
    insert into app.source_state_events
      (store_source_id, seq, changed_column, old_value, new_value, actor_user_id, actor_role)
    values (new.id, v_seq, 'public_visibility', old.public_visibility, new.public_visibility, v_actor, v_role);
  end if;
  return new;
end;
$$;

create trigger store_sources_state_events
  after update of run_mode, public_visibility on app.store_sources
  for each row execute function app.store_sources_state_events();

create function app.store_certifications_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.store_certifications is append-only (source %)', old.store_source_id
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger store_certifications_immutable
  before update or delete on app.store_certifications
  for each row execute function app.store_certifications_immutable();

create function app.source_state_events_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.source_state_events is append-only (source % seq %)', old.store_source_id, old.seq
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger source_state_events_immutable
  before update or delete on app.source_state_events
  for each row execute function app.source_state_events_immutable();

grant select, insert on app.retailers, app.retailer_regions to rumaq_app;
grant select, insert, update on app.store_sources to rumaq_app;
grant select, insert on app.store_certifications, app.source_state_events to rumaq_app;
grant select on app.retailers, app.retailer_regions, app.store_sources,
  app.store_certifications, app.source_state_events to rumaq_readonly;
