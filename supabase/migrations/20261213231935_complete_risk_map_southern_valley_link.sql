CREATE OR REPLACE FUNCTION public.risk_seed_board(p_game_id uuid, p_target_players integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  insert into public.risk_territories(game_id,territory_id,territory_name,continent,owner_seat,armies,neighbors)
  select p_game_id,s.territory_id,s.territory_name,s.continent,
         (((row_number() over(order by random()))-1)::integer % p_target_players)+1,
         1,s.neighbors
  from (values
    ('v01','Borgo delle Marmotte','Valle dei Topoloni',array['v02','v06','i01','o01']::text[]),
    ('v02','Bosco del Reiner','Valle dei Topoloni',array['v01','v03','i02','o02']::text[]),
    ('v03','Ponte del Bisio','Valle dei Topoloni',array['v02','v04','i03','o03']::text[]),
    ('v04','Torre dei Topoloni','Valle dei Topoloni',array['v03','v05','a04','o04']::text[]),
    ('v05','Collina di Chef','Valle dei Topoloni',array['v04','v06','a05','o05']::text[]),
    ('v06','Piazza Sant’Anna','Valle dei Topoloni',array['v05','v01','i06','a06','o06']::text[]),
    ('i01','Forte Furiosa','Impero d’Acciaio',array['i02','i06','v01','a01']::text[]),
    ('i02','Deserto di Ivan','Impero d’Acciaio',array['i01','i03','v02','a02']::text[]),
    ('i03','Bastione di Samu','Impero d’Acciaio',array['i02','i04','v03','a03']::text[]),
    ('i04','Porto di Marta','Impero d’Acciaio',array['i03','i05','o04','a04']::text[]),
    ('i05','Crinale di Bera','Impero d’Acciaio',array['i04','i06','o05','a05']::text[]),
    ('i06','Isola di Manu','Impero d’Acciaio',array['i05','i01','v06','a06']::text[]),
    ('a01','Miniera d’Aura','Terre dell’Aura',array['a02','a06','i01','o01']::text[]),
    ('a02','Città delle Carte','Terre dell’Aura',array['a01','a03','i02','o02']::text[]),
    ('a03','Rocca Omega','Terre dell’Aura',array['a02','a04','i03','o03']::text[]),
    ('a04','Mercato Dimenticato','Terre dell’Aura',array['a03','a05','v04','o04','i04']::text[]),
    ('a05','Caverna Forbidden','Terre dell’Aura',array['a04','a06','v05','o05','i05']::text[]),
    ('a06','Monte delle Streghe','Terre dell’Aura',array['a05','a01','i06','o06','v06']::text[]),
    ('o01','Palude Nera','Regno delle Ombre',array['o02','o06','a01','v01']::text[]),
    ('o02','Cimitero dei Titani','Regno delle Ombre',array['o01','o03','a02','v02']::text[]),
    ('o03','Baia del Kraken','Regno delle Ombre',array['o02','o04','a03','v03']::text[]),
    ('o04','Foresta Rossa','Regno delle Ombre',array['o03','o05','i04','a04','v04']::text[]),
    ('o05','Tempio del Caos','Regno delle Ombre',array['o04','o06','i05','a05','v05']::text[]),
    ('o06','Torre dell’Infinito','Regno delle Ombre',array['o05','o01','a06','v06']::text[])
  ) as s(territory_id,territory_name,continent,neighbors);
end;
$function$

;
revoke all on function public.risk_seed_board(uuid,integer) from public,anon,authenticated;
