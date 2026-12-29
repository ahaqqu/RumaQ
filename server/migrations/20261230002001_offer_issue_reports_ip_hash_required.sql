-- #1145: the public report path always records a client key; a null hash is
-- the fail-open state and is no longer representable.
do $$
begin
  if exists (select 1 from app.offer_issue_reports where reporter_ip_hash is null) then
    raise exception 'app.offer_issue_reports holds rows without reporter_ip_hash (#1145); resolve before applying'
      using errcode = 'P0001';
  end if;
end $$;

alter table app.offer_issue_reports alter column reporter_ip_hash set not null;
