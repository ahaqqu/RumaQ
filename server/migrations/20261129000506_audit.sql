-- The audit ledger (design §5.2, R8): private, like everything that names
-- users. Append-only (§5.4 item 8): the BEFORE INSERT trigger fills the
-- actor from the session (rumaq.user_id / rumaq.actor_role, the R4b GUCs)
-- and raises when it is absent — an audit row is a receipt, and a receipt
-- without an actor is a bug. subject_type/subject_id are polymorphic
-- (no FK is possible; the R13 precedent for private tables); before/after
-- are bounded jsonb snapshots (§4.1). R8 owns exactly one write path
-- (source visibility changes, plan-R8 Decided reading 8); there is no
-- generic audit bus — Phase 5 wires its admin mutations through the same
-- repository. No RLS: no tenant key (actor_user_id is not user_id), access
-- is system-driven, and the catalog lint's exemption list learns it (the
-- auth_identities precedent). rumaq_readonly gets nothing: the readonly
-- role fails closed on private (decision 20).
create table private.audit_events (
  id              uuid primary key,
  actor_kind      text not null check (actor_kind in ('user', 'system')),
  actor_user_id   uuid,
  actor_role      text,
  action          text not null check (action <> ''),
  subject_type    text not null check (subject_type <> ''),
  subject_id      uuid,
  request_id      text,
  idempotency_key text,
  before          jsonb,
  after           jsonb,
  ip              inet,
  recorded_at     timestamptz not null default now()
);

create function private.audit_events_actor() returns trigger
  language plpgsql
as $$
declare
  v_actor uuid := nullif(current_setting('rumaq.user_id', true), '')::uuid;
begin
  if v_actor is null then
    raise exception 'an audit row requires an actor (rumaq.user_id unset)'
      using errcode = '42501';
  end if;
  new.actor_user_id := v_actor;
  new.actor_role := nullif(current_setting('rumaq.actor_role', true), '');
  return new;
end;
$$;

create trigger audit_events_actor
  before insert on private.audit_events
  for each row execute function private.audit_events_actor();

create function private.audit_events_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'private.audit_events is append-only (action %)', old.action
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger audit_events_immutable
  before update or delete on private.audit_events
  for each row execute function private.audit_events_immutable();

grant select, insert on private.audit_events to rumaq_app;
