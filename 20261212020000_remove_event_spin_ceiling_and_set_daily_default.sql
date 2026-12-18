-- Daily play no longer has a lifetime per-event spin ceiling.
alter table public.wheel_spins
  drop constraint if exists wheel_spins_spin_number_check;
alter table public.wheel_spins
  add constraint wheel_spins_spin_number_check check (spin_number >= 1);

alter table public.wheel_events
  alter column spins_per_user set default 5;
alter table public.wheel_events
  drop constraint if exists wheel_events_spins_per_user_check;
alter table public.wheel_events
  add constraint wheel_events_spins_per_user_check check (spins_per_user >= 1);

-- Existing active editions no longer display the obsolete three-spin value.
update public.wheel_events
set spins_per_user = 5
where status = 'active';
