-- Issue #1011: aggregate public search terms with no identifiers.
-- One row per (normalised term, Asia/Jakarta day): the term, the day bucket,
-- the number of searches, how many returned no offers, and the last result
-- count. No column can hold an IP address, account, device, or session.
-- Retention: rows older than 400 days are deleted at most once a day per
-- web-api process (400 days is enforced by the route's retention pass).

create table app.public_search_term_daily (
  term                 text not null check (char_length(term) between 1 and 80),
  day                  date not null,
  searches             integer not null check (searches >= 0),
  zero_result_searches integer not null check (zero_result_searches >= 0),
  last_result_count    integer not null check (last_result_count >= 0),
  primary key (term, day)
);

-- The public route writes the aggregate upsert; retention deletes old rows.
grant select, insert, update, delete on app.public_search_term_daily to rumaq_app;
-- SQL-only reading by the owner; there is no API or admin view.
grant select on app.public_search_term_daily to rumaq_readonly;
