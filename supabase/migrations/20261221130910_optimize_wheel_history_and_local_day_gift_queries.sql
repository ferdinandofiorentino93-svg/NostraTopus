CREATE INDEX IF NOT EXISTS wheel_spins_event_created_at_id_idx
  ON public.wheel_spins (event_id, created_at, id);

CREATE INDEX IF NOT EXISTS wheel_point_gifts_sender_local_day_idx
  ON public.wheel_point_gifts (
    sender_user_id,
    ((created_at AT TIME ZONE 'Europe/Rome')::date)
  );

CREATE INDEX IF NOT EXISTS wheel_point_gifts_recipient_local_day_idx
  ON public.wheel_point_gifts (
    recipient_user_id,
    ((created_at AT TIME ZONE 'Europe/Rome')::date)
  );
