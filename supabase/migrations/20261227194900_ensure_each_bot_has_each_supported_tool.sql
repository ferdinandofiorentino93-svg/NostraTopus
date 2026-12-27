INSERT INTO private.enemy_bot_inventory(bot_id,ability_code,quantity,updated_at)
SELECT b.id,stock.ability_code,1,pg_catalog.now()
FROM public.enemy_bot_profiles b
CROSS JOIN (VALUES
 ('macumba'::text),
 ('stalking'::text),
 ('smarmellata'::text),
 ('sbugbata_finale'::text),
 ('sbugbata_tecnofolle'::text),
 ('trollata'::text),
 ('cacca_ad_orologia'::text),
 ('scaccolata'::text)
) stock(ability_code)
WHERE b.status='active'
ON CONFLICT (bot_id,ability_code) DO UPDATE
SET quantity=greatest(private.enemy_bot_inventory.quantity,1),
    updated_at=pg_catalog.now();
