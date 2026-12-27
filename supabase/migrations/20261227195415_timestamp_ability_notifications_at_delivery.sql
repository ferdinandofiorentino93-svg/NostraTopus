CREATE OR REPLACE FUNCTION private.notify_ability_attack(
  p_target_user_id uuid,
  p_ability_code text,
  p_blocked boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_ability_name text;
  v_title text;
  v_body text;
BEGIN
  IF p_target_user_id IS NULL THEN RETURN; END IF;

  v_ability_name := CASE p_ability_code
    WHEN 'macumba' THEN 'Macumba'
    WHEN 'stalking' THEN 'Stalking'
    WHEN 'smarmellata' THEN 'Smarmellata'
    WHEN 'sbugbata_finale' THEN 'Sbugbata finale'
    WHEN 'sbugbata_tecnofolle' THEN 'Sbugbata Tecnofolle'
    WHEN 'trollata' THEN 'Trollata'
    WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
    WHEN 'scaccolata' THEN 'Scaccolata'
    ELSE NULL
  END;
  IF v_ability_name IS NULL THEN RETURN; END IF;

  IF p_blocked THEN
    v_title := 'IL TUO SCUDO HA RESPINTO UN ATTACCO';
    v_body := 'Qualcuno ha tentato di usare ' || v_ability_name ||
      ' contro di te, ma la tua protezione Non è dignitoso ha respinto l’effetto. ' ||
      'Nessun effetto applicato. L’identità resta nell’ombra.';
  ELSE
    v_title := 'QUESTO STRUMENTOPOLO È STATO USATO CONTRO DI TE';
    v_body := CASE p_ability_code
      WHEN 'macumba' THEN
        'Strumento utilizzato: Macumba. Per un mese, nelle Sfide da 90 secondi perdi un punto per ogni risposta; a Tokyo inizi con una vita in meno, a UNO con una carta in più e a Risiko con un rinforzo in meno al primo turno. Ogni penalità trasferisce un punto classifica a chi ha lanciato Macumba. Non cercare il colpevole: l’identità resta nell’ombra.'
      WHEN 'stalking' THEN
        'Strumento utilizzato: Stalking. Qualcuno ha frugato tra le tue previsioni. L’identità resta nell’ombra.'
      WHEN 'smarmellata' THEN
        'Strumento utilizzato: Smarmellata. Una tua puntata è stata annullata e rimborsata; la scommessa resta aperta per gli altri. Chi ha mosso il colpo resta nell’ombra.'
      WHEN 'sbugbata_finale' THEN
        'Strumento utilizzato: Sbugbata finale. I tuoi punti totali sono stati dimezzati. Il mittente resta nell’ombra.'
      WHEN 'sbugbata_tecnofolle' THEN
        'Strumento utilizzato: Sbugbata Tecnofolle. La sua potenza equivale a tre Sbugbate Finali e può azzerare tutta l’Aura disponibile. Il mittente resta nell’ombra.'
      WHEN 'trollata' THEN
        'Strumento utilizzato: Trollata. Per 24 ore, ogni 3 Aura che perdi o spendi dal portafoglio fanno guadagnare 1 punto Aura a chi ti ha colpito. Le frazioni si accumulano. L’identità resta nell’ombra.'
      WHEN 'cacca_ad_orologia' THEN
        'Strumento utilizzato: Cacca ad orologeria. L’effetto è attivo da adesso: la prima bustina che apri entro 60 minuti ha il 70% di probabilità di contenere una carta Indegna per ciascuna carta estratta, senza limite di una Indegna per bustina. L’identità resta nell’ombra.'
      WHEN 'scaccolata' THEN
        'Strumento utilizzato: Scaccolata. Per 24 ore puoi bruciare soltanto carte Dignitose e Non Dignitose. L’identità resta nell’ombra.'
      ELSE
        'Strumento utilizzato: ' || v_ability_name || '. L’identità resta nell’ombra.'
    END;
  END IF;

  INSERT INTO public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id, created_at
  )
  VALUES (
    p_target_user_id, 'ability_attack', v_title, v_body,
    'ability_attack', pg_catalog.gen_random_uuid(), pg_catalog.clock_timestamp()
  );
END;
$function$;