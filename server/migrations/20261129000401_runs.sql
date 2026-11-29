-- The runs substrate (design §5.2, R7): one row per pipeline run, keyed by
-- the pipeline's stable run UUID (app-supplied, newId(); no database
-- default on any primary key). status is the kernel's run_state machine,
-- enforced by a BEFORE UPDATE OF status trigger reading app.state_transitions
-- (machine 'run' — the rows exist since 20261129000002). §5.2's exact column
-- list governs: no `version` column (plan-R7 Decided reading 5) — the run's
-- concurrency record is its append-only event sequence plus the row lock
-- the trigger rides on. next_event_seq is the event counter the run_events
-- trigger consumes; the identity columns are immutable by trigger (the
-- evidence_assets pattern), status and next_event_seq are the only mutable
-- columns. command_kind is text + CHECK, never an enum (plan-R7 Decided
-- reading 7): a new command is a design decision, not a migration edit.
--
-- run_events: the ordered, append-only event log. seq is NEVER supplied by
-- the client — the BEFORE INSERT trigger assigns it from the parent counter
-- under a row lock, so two concurrent appends for one run serialize and get
-- distinct seqs. The ledger rules of §5.4 item 8 apply: the app role gets
-- insert and select only, and a deny-mutation trigger with the
-- rumaq.allow_mutation repair escape raises 42501 on any update or delete.
create table app.pipeline_runs (
  id                  uuid primary key,
  command_kind        text not null check (command_kind in ('discover', 'extract', 'reprocess', 'review', 'publish')),
  status              app.run_state not null,
  pipeline_release_ref text not null check (pipeline_release_ref <> ''),
  config              jsonb not null,
  next_event_seq      int not null default 1 check (next_event_seq >= 1),
  created_at          timestamptz not null default now()
);

create table app.run_events (
  run_id     uuid not null references app.pipeline_runs (id),
  seq        int not null,
  event_type text not null check (event_type <> ''),
  payload    jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key (run_id, seq)
);

create function app.run_events_assign_seq() returns trigger
  language plpgsql
as $$
declare
  v int;
begin
  select next_event_seq into v from app.pipeline_runs where id = new.run_id for update;
  if v is null then
    raise exception 'run % does not exist', new.run_id using errcode = '23503';
  end if;
  new.seq := v;
  update app.pipeline_runs set next_event_seq = v + 1 where id = new.run_id;
  return new;
end;
$$;

create trigger run_events_assign_seq
  before insert on app.run_events
  for each row execute function app.run_events_assign_seq();

create function app.pipeline_runs_immutable() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.command_kind is distinct from old.command_kind
      or new.pipeline_release_ref is distinct from old.pipeline_release_ref
      or new.config is distinct from old.config
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.pipeline_runs identity is immutable (run %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger pipeline_runs_immutable
  before update on app.pipeline_runs
  for each row execute function app.pipeline_runs_immutable();

create function app.pipeline_runs_state() returns trigger
  language plpgsql
as $$
begin
  if new.status is distinct from old.status and not exists (
    select 1 from app.state_transitions t
    where t.machine = 'run' and t.from_state = old.status::text and t.to_state = new.status::text
  ) then
    raise exception 'illegal run transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pipeline_runs_state
  before update of status on app.pipeline_runs
  for each row execute function app.pipeline_runs_state();

create function app.run_events_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.run_events is append-only (run % seq %)', old.run_id, old.seq
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger run_events_immutable
  before update or delete on app.run_events
  for each row execute function app.run_events_immutable();

grant select, insert, update on app.pipeline_runs to rumaq_app;
grant select, insert on app.run_events to rumaq_app;
grant select on app.pipeline_runs, app.run_events to rumaq_readonly;
