BEGIN;

ALTER TABLE private.strumentopoli_target_effects
  ADD COLUMN IF NOT EXISTS shield_invalidated_at timestamptz;

UPDATE public.ability_catalog
SET description = 'Scegli un altro Topolone e disattiva tutte le sue protezioni ancora attive: scudo automatico di Sbugbata finale, Smarmellata, Trollata, Cacca ad orologeria, Scaccolata, protezione monouso Non è dignitoso e scudi temporanei di JumanJi. Un solo utilizzo.'
WHERE code='pioggia_di_tunori';

DO $pioggia$
DECLARE
  v_definition text;
  v_anchor text;
  v_old_expression text;
  v_new_expression text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef('private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'v_tunori_strumentopoli')=0 THEN
    v_anchor:='  v_tunori_jumanji_smarmellata integer := 0;';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Dichiarazioni Pioggia di tunori non trovate.';
    END IF;
    v_definition:=pg_catalog.replace(v_definition,v_anchor,
      v_anchor||E'\n  v_tunori_strumentopoli integer := 0;');

    v_anchor:='        and shield.shield_expires_at > pg_catalog.now()';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Controllo scudo Strumentopoli non trovato.';
    END IF;
    v_definition:=pg_catalog.replace(v_definition,v_anchor,
      v_anchor||E'\n        and shield.shield_invalidated_at is null');

    v_anchor:=E'    get diagnostics v_tunori_jumanji_smarmellata = row_count;\n\n    update public.user_abilities';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Punto di inserimento Pioggia per gli scudi Strumentopoli non trovato.';
    END IF;
    v_definition:=pg_catalog.replace(v_definition,v_anchor,
      E'    get diagnostics v_tunori_jumanji_smarmellata = row_count;\n\n'
      ||E'    update private.strumentopoli_target_effects\n'
      ||E'    set shield_invalidated_at = pg_catalog.now()\n'
      ||E'    where target_user_id = p_target_user_id\n'
      ||E'      and shield_expires_at > pg_catalog.now()\n'
      ||E'      and shield_invalidated_at is null;\n'
      ||E'    get diagnostics v_tunori_strumentopoli = row_count;\n\n'
      ||'    update public.user_abilities');

    v_old_expression:='v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata';
    v_new_expression:=v_old_expression||' + v_tunori_strumentopoli';
    IF pg_catalog.strpos(v_definition,v_old_expression)=0 THEN
      RAISE EXCEPTION 'Espressioni dei conteggi di Pioggia di tunori non trovate.';
    END IF;
    v_definition:=pg_catalog.replace(v_definition,v_old_expression,v_new_expression);
    EXECUTE v_definition;
  END IF;
END;
$pioggia$;

DO $massimo$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef('private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'trollata_shield_active')=0 THEN
    v_anchor:=E'          ''jumanji_smarmellata_shield_expires_at'', jumanji.smarmellata_shield_until,';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Campi JSON JumanJi di Massimo Boldi non trovati.';
    END IF;
    v_replacement:=v_anchor||E'\n'
      ||E'          ''trollata_shield_active'', strumentopoli.trollata_expires_at is not null,\n'
      ||E'          ''trollata_shield_expires_at'', strumentopoli.trollata_expires_at,\n'
      ||E'          ''cacca_ad_orologia_shield_active'', strumentopoli.cacca_expires_at is not null,\n'
      ||E'          ''cacca_ad_orologia_shield_expires_at'', strumentopoli.cacca_expires_at,\n'
      ||E'          ''scaccolata_shield_active'', strumentopoli.scaccolata_expires_at is not null,\n'
      ||E'          ''scaccolata_shield_expires_at'', strumentopoli.scaccolata_expires_at,';
    v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

    v_anchor:='(case when jumanji.smarmellata_shield_until is not null then 1 else 0 end)';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Conteggio scudi Massimo Boldi non trovato.';
    END IF;
    v_definition:=pg_catalog.replace(v_definition,v_anchor,
      v_anchor||E' +\n'
      ||E'            (case when strumentopoli.trollata_expires_at is not null then 1 else 0 end) +\n'
      ||E'            (case when strumentopoli.cacca_expires_at is not null then 1 else 0 end) +\n'
      ||E'            (case when strumentopoli.scaccolata_expires_at is not null then 1 else 0 end)');

    v_anchor:=E'    ) jumanji on true\n    where player.id <> v_user_id';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Join di JumanJi in Massimo Boldi non trovato.';
    END IF;
    v_replacement:=E'    ) jumanji on true\n'
      ||E'    left join lateral (\n'
      ||E'      select\n'
      ||E'        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = ''trollata'' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as trollata_expires_at,\n'
      ||E'        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = ''cacca_ad_orologia'' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as cacca_expires_at,\n'
      ||E'        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = ''scaccolata'' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as scaccolata_expires_at\n'
      ||E'      from private.strumentopoli_target_effects effect\n'
      ||E'      where effect.target_user_id = player.id\n'
      ||E'    ) strumentopoli on true\n'
      ||E'    where player.id <> v_user_id';
    v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

    v_anchor:=E'        or jumanji.smarmellata_shield_until is not null\n      );';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
      RAISE EXCEPTION 'Filtro scudi di Massimo Boldi non trovato.';
    END IF;
    v_replacement:=E'        or jumanji.smarmellata_shield_until is not null\n'
      ||E'        or strumentopoli.trollata_expires_at is not null\n'
      ||E'        or strumentopoli.cacca_expires_at is not null\n'
      ||E'        or strumentopoli.scaccolata_expires_at is not null\n'
      ||E'      );';
    v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

    EXECUTE v_definition;
  END IF;
END;
$massimo$;

COMMIT;