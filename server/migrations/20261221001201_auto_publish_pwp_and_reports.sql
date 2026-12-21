-- Auto-publish PWP minimum spend column on app.offer_versions and public
-- offer issue reports table (#961 under #932).
--
-- Keeps app.offer_versions append-only past pending_review (only allowing the
-- accepted -> superseded transition without rumaq.allow_mutation) and creates
-- app.offer_issue_reports with application-supplied UUID primary keys.

-- ---------------------------------------------------------------------------
-- 1. Add pwp_min_spend_idr to app.offer_versions and update guard trigger
-- ---------------------------------------------------------------------------

alter table app.offer_versions
  add column pwp_min_spend_idr bigint check (pwp_min_spend_idr is null or pwp_min_spend_idr >= 0);

create or replace function app.offer_versions_guard() returns trigger
  language plpgsql
as $$
begin
  if old.state in ('accepted', 'superseded', 'rejected')
    and nullif(current_setting('rumaq.allow_mutation', true), '') is null
    and not (old.state = 'accepted' and new.state = 'superseded') then
    if (new.id is distinct from old.id
        or new.offer_id is distinct from old.offer_id
        or new.offer_seq is distinct from old.offer_seq
        or new.campaign_revision_id is distinct from old.campaign_revision_id
        or new.product_id is distinct from old.product_id
        or new.valid_during is distinct from old.valid_during
        or new.member_required is distinct from old.member_required
        or new.multi_buy_quantity is distinct from old.multi_buy_quantity
        or new.multi_buy_total is distinct from old.multi_buy_total
        or new.quantity_limit is distinct from old.quantity_limit
        or new.quantity_limit_detail is distinct from old.quantity_limit_detail
        or new.promo_labels is distinct from old.promo_labels
        or new.multi_buy is distinct from old.multi_buy
        or new.payment_or_channel_condition is distinct from old.payment_or_channel_condition
        or new.regional_note is distinct from old.regional_note
        or new.pwp_min_spend_idr is distinct from old.pwp_min_spend_idr
        or new.reference_basis is distinct from old.reference_basis
        or new.reference_amount is distinct from old.reference_amount
        or new.decided_by is distinct from old.decided_by
        or new.decided_at is distinct from old.decided_at
        or new.created_at is distinct from old.created_at) then
      raise exception 'app.offer_versions is append-only past pending_review (version %)', old.id
        using errcode = '42501';
    end if;
  end if;
  new.version := old.version + 1;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Create app.offer_issue_reports
-- ---------------------------------------------------------------------------

create table app.offer_issue_reports (
  id               uuid primary key,
  offer_id         uuid not null references app.offers (id),
  offer_version_id uuid references app.offer_versions (id),
  reason           text not null check (reason in (
    'wrong_price',
    'wrong_name',
    'wrong_image',
    'wrong_category',
    'expired_or_unavailable',
    'wrong_condition',
    'other'
  )),
  notes            text check (notes is null or char_length(notes) <= 500),
  reporter_user_id uuid,
  reporter_ip_hash text,
  status           text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by      uuid,
  resolved_at      timestamptz,
  created_at       timestamptz not null default now()
);

create index offer_issue_reports_status_created_idx
  on app.offer_issue_reports (status, created_at desc);

create index offer_issue_reports_offer_created_idx
  on app.offer_issue_reports (offer_id, created_at desc);

create index offer_issue_reports_ip_created_idx
  on app.offer_issue_reports (reporter_ip_hash, created_at desc);

grant select, insert, update on app.offer_issue_reports to rumaq_app;
grant select on app.offer_issue_reports to rumaq_readonly;
