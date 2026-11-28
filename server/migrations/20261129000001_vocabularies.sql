  -- Every kernel vocabulary is a PostgreSQL enum; the kernel is the reviewed
  -- statement, PostgreSQL the enforcement (design §5.1, §6). The sync test
  -- reads pg_enum for schema app and asserts set equality both ways against
  -- the kernel record. Values are transcribed from the kernel picklists, in
  -- the kernel's own order; the sync test is order-blind on purpose.
  create type app.run_state as enum (
    'queued', 'discovering', 'capturing', 'extracting', 'normalizing',
    'identity_review', 'release_review', 'publishing', 'published',
    'failed', 'cancelled'
  );

  create type app.campaign_revision_state as enum (
    'discovered', 'capturing', 'complete', 'coverage_failed', 'review_required'
  );

  create type app.offer_version_state as enum (
    'draft', 'pending_review', 'accepted', 'superseded', 'rejected'
  );

  create type app.publication_state as enum (
    'draft', 'blocked', 'awaiting_approval', 'approved', 'publishing',
    'published', 'withdrawn'
  );

  create type app.source_mode as enum (
    'disabled', 'manual_only', 'scheduled', 'suspended'
  );

  create type app.price_basis as enum ('member', 'shelf');

  create type app.reference_basis as enum ('printed_original', 'dated_prior_approved');

  create type app.disposition as enum ('accepted', 'rejected', 'blocker', 'quarantined');
