-- Review storage (design §5.2, R8): typed queues with one open task per
-- subject (the partial unique index §5.2 names), and the append-only
-- decision ledger with the named actor, the expected version and the
-- before/after evidence (§4.2's review row). state is text + CHECK, not a
-- kernel vocabulary and not an enum (the R6 owner_type precedent): the
-- kernel's machines record names no review machine — the task's lifecycle
-- is R8's own two-state shape; a third state would be a design decision,
-- not a migration edit. The decision's expected_version is the task's
-- version at decision time (§5.4 item 7's optimistic rule; the repository
-- decides only an open task at the version it read — zero rows means a
-- concurrent change, refused).
create table app.review_tasks (
  id           uuid primary key,
  queue        text not null check (queue <> ''),
  subject_type text not null check (subject_type <> ''),
  subject_id   uuid not null,
  created_by   uuid,
  state        text not null check (state in ('open', 'decided')),
  version      int not null default 1,
  created_at   timestamptz not null default now()
);

create unique index review_tasks_one_open
  on app.review_tasks (queue, subject_type, subject_id)
  where state = 'open';

create table app.review_decisions (
  id              uuid primary key,
  task_id         uuid not null references app.review_tasks (id),
  decision        text not null check (decision <> ''),
  actor_user_id   uuid not null,
  expected_version int not null check (expected_version >= 1),
  before          jsonb,
  after           jsonb,
  recorded_at     timestamptz not null default now()
);

create function app.review_tasks_guard() returns trigger
  language plpgsql
as $$
begin
  if (new.id is distinct from old.id
      or new.queue is distinct from old.queue
      or new.subject_type is distinct from old.subject_type
      or new.subject_id is distinct from old.subject_id
      or new.created_by is distinct from old.created_by
      or new.created_at is distinct from old.created_at)
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.review_tasks identity is immutable (task %)', old.id
      using errcode = '42501';
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger review_tasks_guard
  before update on app.review_tasks
  for each row execute function app.review_tasks_guard();

create function app.review_decisions_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.review_decisions is append-only (task %)', old.task_id
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger review_decisions_immutable
  before update or delete on app.review_decisions
  for each row execute function app.review_decisions_immutable();

grant select, insert, update on app.review_tasks to rumaq_app;
grant select, insert on app.review_decisions to rumaq_app;
grant select on app.review_tasks, app.review_decisions to rumaq_readonly;
