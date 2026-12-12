-- Allow in-app and push notifications for Bingo round lifecycle events.
alter table public.user_notifications
  drop constraint if exists user_notifications_notification_type_check;
alter table public.user_notifications
  add constraint user_notifications_notification_type_check
  check (notification_type = any (array[
    'new_bet'::text,
    'new_prediction'::text,
    'ability_attack'::text,
    'wheel_reward'::text,
    'challenge'::text,
    'bingo_result'::text
  ]));

alter table public.user_notifications
  drop constraint if exists user_notifications_reference_type_check;
alter table public.user_notifications
  add constraint user_notifications_reference_type_check
  check (reference_type = any (array[
    'bet'::text,
    'prediction'::text,
    'ability_attack'::text,
    'wheel'::text,
    'challenge'::text,
    'bingo'::text
  ]));
