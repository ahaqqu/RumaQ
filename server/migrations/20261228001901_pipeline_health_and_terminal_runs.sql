-- #1193 Slice 2a (D1 = Option A):
-- 1. Append-only operational ledger app.scheduled_tick_events for scheduled tick heartbeats.
-- 2. Functional index on app.pipeline_runs for O(log N) latest-run health lookups by storeCode.
-- 3. Terminal 'succeeded' run state + 6 additive transitions in app.state_transitions (37 -> 43).

create table app.scheduled_tick_events (
  id                     uuid primary key,
  store_source_id        uuid not null references app.store_sources (id),
  store_code             text not null check (btrim(store_code) <> ''),
  status                 text not null check (status in (
    'ok', 'noop', 'skipped', 'paused_mid_run',
    'error', 'sentinel', 'auto_publish_incomplete', 'budget_aborted'
  )),
  exit_code              smallint not null check (exit_code in (0, 1, 2, 3)),
  reason                 text not null check (btrim(reason) <> '' and char_length(reason) <= 120),
  sentinel_or_error_code text check (sentinel_or_error_code is null or char_length(sentinel_or_error_code) <= 120),
  error_message          text check (error_message is null or char_length(error_message) <= 1000),
  run_mode_observed      text check (
    run_mode_observed is null
    or run_mode_observed in ('disabled', 'manual_only', 'scheduled', 'suspended')
  ),
  duration_ms            int not null check (duration_ms >= 0),
  revisions_found        int not null default 0 check (revisions_found >= 0),
  revisions_skipped      int not null default 0 check (revisions_skipped >= 0),
  revisions_extracted    int not null default 0 check (revisions_extracted >= 0),
  offers_published       int not null default 0 check (offers_published >= 0),
  tiles_held             int not null default 0 check (tiles_held >= 0),
  non_promo_detected     int not null default 0 check (non_promo_detected >= 0),
  spend_usd              numeric(10, 6) not null default 0 check (spend_usd >= 0),
  max_spend_usd          numeric(10, 6) check (max_spend_usd is null or max_spend_usd >= 0),
  calls_used             int not null default 0 check (calls_used >= 0),
  pipeline_release_ref   text not null check (btrim(pipeline_release_ref) <> '' and char_length(pipeline_release_ref) <= 200),
  recorded_at            timestamptz not null,
  created_at             timestamptz not null default now()
);

create index scheduled_tick_events_store_recorded_idx
  on app.scheduled_tick_events (store_source_id, recorded_at desc, id desc);

create trigger scheduled_tick_events_immutable
  before update or delete on app.scheduled_tick_events
  for each row execute function app.phase5_ledger_immutable();

grant select, insert on app.scheduled_tick_events to rumaq_app;
grant select on app.scheduled_tick_events to rumaq_readonly;

create index pipeline_runs_store_kind_created_idx
  on app.pipeline_runs ((config->>'storeCode'), command_kind, created_at desc, id desc)
  where config ? 'storeCode';

-- In PG17, ALTER TYPE ... ADD VALUE is safe inside a transaction as long as
-- the new enum label is not referenced as an app.run_state literal in the same
-- transaction. app.state_transitions stores from_state/to_state as text.
alter type app.run_state add value if not exists 'succeeded';

insert into app.state_transitions (machine, from_state, to_state) values
  ('run', 'queued',      'extracting'),
  ('run', 'queued',      'failed'),
  ('run', 'queued',      'cancelled'),
  ('run', 'discovering', 'succeeded'),
  ('run', 'capturing',   'succeeded'),
  ('run', 'extracting',  'succeeded')
on conflict do nothing;
