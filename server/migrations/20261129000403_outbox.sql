-- The transactional outbox (design §5.2, §8 item 8, R7): the event row is
-- written in the same transaction as the domain change; the worker claims
-- due rows with FOR UPDATE SKIP LOCKED under a fenced lease (lease_token is
-- app-supplied — gen_random_uuid is banned), and records each delivery
-- attempt in outbox_deliveries, append-only. The event's identity columns
-- (id, event_type, payload, available_at, created_at) are immutable by
-- trigger; the lease/delivery columns are the only mutable ones. Deletion
-- of an event row is denied outright — an event is never lost.
-- The partial index serves the fresh-row claim; "due" is the query
-- predicate (available_at <= now(), not immutable enough for an index
-- predicate), and an expired lease is the rare OR branch the same query
-- scans (plan-R7 Step 6's claim SQL).
create table app.outbox_events (
  id          uuid primary key,
  event_type  text not null check (event_type <> ''),
  payload     jsonb not null,
  available_at timestamptz not null,
  lease_token uuid,
  lease_until timestamptz,
  attempts    int not null default 0 check (attempts >= 0),
  delivered_at timestamptz,
  created_at  timestamptz not null default now(),
  check ((lease_token is null) = (lease_until is null)),
  check (delivered_at is null or (lease_token is null and lease_until is null))
);

create index outbox_events_due_idx
  on app.outbox_events (available_at)
  where delivered_at is null and lease_until is null;

create table app.outbox_deliveries (
  event_id   uuid not null references app.outbox_events (id),
  attempt_no int not null check (attempt_no >= 1),
  recorded_at timestamptz not null default now(),
  primary key (event_id, attempt_no)
);

create function app.outbox_events_immutable() returns trigger
  language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
      raise exception 'app.outbox_events rows are never deleted (event %)', old.id
        using errcode = '42501';
    end if;
    return old;
  end if;
  if (new.id is distinct from old.id
      or new.event_type is distinct from old.event_type
      or new.payload is distinct from old.payload
      or new.available_at is distinct from old.available_at
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.outbox_events identity is immutable (event %)', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger outbox_events_immutable
  before update or delete on app.outbox_events
  for each row execute function app.outbox_events_immutable();

create function app.outbox_deliveries_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.outbox_deliveries is append-only (event % attempt %)', old.event_id, old.attempt_no
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger outbox_deliveries_immutable
  before update or delete on app.outbox_deliveries
  for each row execute function app.outbox_deliveries_immutable();

grant select, insert, update on app.outbox_events to rumaq_app;
grant select, insert on app.outbox_deliveries to rumaq_app;
grant select on app.outbox_events, app.outbox_deliveries to rumaq_readonly;
