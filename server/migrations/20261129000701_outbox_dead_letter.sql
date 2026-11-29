-- The outbox poison cap (design §8 item 8, the W2 finding): an event whose
-- delivery keeps failing must not claim forever. attempts is the ceiling's
-- counter — the claim bumps it once per lease — and dead_lettered_at is the
-- terminal state: once set, every future claim refuses the row, so the
-- queue drains past it instead of retrying it forever.
-- The state is observable (the worker logs an error per newly
-- dead-lettered event) and re-drivable: a repair migration (as
-- rumaq_migrator) clears dead_lettered_at to return the event to the claim
-- pool; the consumer must re-check the effect by hand first, because
-- at-least-once delivery means an earlier attempt may already have applied
-- it. The column is app-mutable like the lease pair — the repair path needs
-- no second role.
-- Constraints: delivery beats death (a delivered event is never
-- dead-lettered), and a dead-lettered row carries no lease (the sweep
-- clears the lease pair when it marks the row; the existing pair-equality
-- check covers lease_until).
alter table app.outbox_events add column dead_lettered_at timestamptz;

alter table app.outbox_events
  add constraint outbox_events_terminal
  check (dead_lettered_at is null or delivered_at is null);

alter table app.outbox_events
  add constraint outbox_events_dead_no_lease
  check (dead_lettered_at is null or lease_token is null);
