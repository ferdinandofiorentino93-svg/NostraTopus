-- Restore the SQL SELECT privilege required by the existing authenticated
-- player catalogue policy. RLS continues to govern which rows are visible.
grant select on table public.collectible_cards to authenticated;

-- Correct the already registered Special in place; do not create a duplicate.
update public.collectible_cards
set name = 'Enry "Yowlupukki"',
    updated_at = now()
where id = '21749032-d104-4a89-b91d-d3a184831ce6'
  and rarity_key = 'special';

update public.collectible_card_private_ids
set internal_id = 'SP-ENRY-JP',
    updated_at = now()
where card_id = '21749032-d104-4a89-b91d-d3a184831ce6'
  and internal_id = 'JUL';
