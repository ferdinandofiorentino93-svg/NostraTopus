
alter table public.risk_territories
  drop constraint if exists risk_territories_armies_check;
alter table public.risk_territories
  add constraint risk_territories_armies_check check (armies >= 0);
