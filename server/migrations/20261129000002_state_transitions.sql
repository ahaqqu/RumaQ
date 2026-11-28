  -- Every state machine, as data: the rows mirror the kernel's machines
  -- record one for one (run 22, campaign_revision 4, offer_version 4,
  -- publication 7). Stateful tables enforce their column with a BEFORE
  -- UPDATE OF state trigger reading this table (design §5.1); those tables
  -- and triggers arrive with the slices that own them. States are text:
  -- the rows span four machines with disjoint vocabularies.
  create table app.state_transitions (
    machine    text not null,
    from_state text not null,
    to_state   text not null,
    primary key (machine, from_state, to_state)
  );

  insert into app.state_transitions (machine, from_state, to_state) values
    ('run', 'queued', 'discovering'),
    ('run', 'discovering', 'capturing'),
    ('run', 'discovering', 'failed'),
    ('run', 'discovering', 'cancelled'),
    ('run', 'capturing', 'extracting'),
    ('run', 'capturing', 'failed'),
    ('run', 'capturing', 'cancelled'),
    ('run', 'extracting', 'normalizing'),
    ('run', 'extracting', 'failed'),
    ('run', 'extracting', 'cancelled'),
    ('run', 'normalizing', 'identity_review'),
    ('run', 'normalizing', 'failed'),
    ('run', 'normalizing', 'cancelled'),
    ('run', 'identity_review', 'release_review'),
    ('run', 'identity_review', 'failed'),
    ('run', 'identity_review', 'cancelled'),
    ('run', 'release_review', 'publishing'),
    ('run', 'release_review', 'failed'),
    ('run', 'release_review', 'cancelled'),
    ('run', 'publishing', 'published'),
    ('run', 'publishing', 'failed'),
    ('run', 'publishing', 'cancelled'),
    ('campaign_revision', 'discovered', 'capturing'),
    ('campaign_revision', 'capturing', 'complete'),
    ('campaign_revision', 'capturing', 'coverage_failed'),
    ('campaign_revision', 'capturing', 'review_required'),
    ('offer_version', 'draft', 'pending_review'),
    ('offer_version', 'pending_review', 'accepted'),
    ('offer_version', 'pending_review', 'rejected'),
    ('offer_version', 'accepted', 'superseded'),
    ('publication', 'draft', 'blocked'),
    ('publication', 'draft', 'awaiting_approval'),
    ('publication', 'blocked', 'approved'),
    ('publication', 'awaiting_approval', 'approved'),
    ('publication', 'approved', 'publishing'),
    ('publication', 'publishing', 'published'),
    ('publication', 'published', 'withdrawn');

  grant select on app.state_transitions to rumaq_app, rumaq_readonly;
