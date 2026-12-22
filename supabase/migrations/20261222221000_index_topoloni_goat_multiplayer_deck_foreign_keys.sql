-- Cover the saved-deck foreign keys used by developer multiplayer matches.
create index if not exists topoloni_goat_mp_host_deck_idx
  on public.topoloni_goat_multiplayer_matches(host_deck_id);
create index if not exists topoloni_goat_mp_guest_deck_idx
  on public.topoloni_goat_multiplayer_matches(guest_deck_id)
  where guest_deck_id is not null;