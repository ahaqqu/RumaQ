-- The idempotency ledger (design §5.2, R7): one row per (client,
-- idempotency key), written complete in the same transaction as the
-- request's effects — the receipt is folded into the INSERT because the
-- app role has no UPDATE grant on a ledger (§5.4 item 8; plan-R7 Decided
-- reading 1). A duplicate INSERT blocks on the primary key until the first
-- transaction commits (then 23505 → replay or 409) or rolls back (then
-- the retry simply becomes the first). No lease, no in-progress state.
-- request_hash is the server-computed canonical hash (sha256 of
-- route + '\n' + key-sorted JSON), bytea like every hash in the schema.
-- client_id is 'pipeline' in Phase 2 (plan-R7 Decided reading 2); the
-- wire-contract cut decides per-client identity.
create table app.ingest_requests (
  client_id       text not null check (client_id <> ''),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  request_hash    bytea not null check (octet_length(request_hash) = 32),
  route           text not null check (route <> ''),
  body            jsonb not null,
  response_status int not null check (response_status between 200 and 599),
  response_body   jsonb not null,
  run_id          uuid references app.pipeline_runs (id),
  created_at      timestamptz not null default now(),
  primary key (client_id, idempotency_key)
);

create function app.ingest_requests_immutable() returns trigger
  language plpgsql
as $$
begin
  if nullif(current_setting('rumaq.allow_mutation', true), '') is null then
    raise exception 'app.ingest_requests is append-only (client % key %)', old.client_id, old.idempotency_key
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger ingest_requests_immutable
  before update or delete on app.ingest_requests
  for each row execute function app.ingest_requests_immutable();

grant select, insert on app.ingest_requests to rumaq_app;
grant select on app.ingest_requests to rumaq_readonly;
