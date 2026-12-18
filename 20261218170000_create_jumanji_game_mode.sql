
create table if not exists public.jumanji_games (
 id uuid primary key default gen_random_uuid(), created_by uuid not null references public.profiles(id) on delete cascade,
 status text not null default 'lobby' check(status in('lobby','active','completed','cancelled')),
 max_players smallint not null default 4 check(max_players between 1 and 8),
 current_turn_user_id uuid references public.profiles(id) on delete set null,
 turn_no integer not null default 0 check(turn_no>=0), winner_user_id uuid references public.profiles(id) on delete set null,
 created_at timestamptz not null default now(), started_at timestamptz, completed_at timestamptz
);
create table if not exists public.jumanji_players (
 game_id uuid not null references public.jumanji_games(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 seat smallint not null check(seat between 1 and 8), username text not null,
 board_position smallint not null default 0 check(board_position between 0 and 47),
 steps_total integer not null default 0 check(steps_total>=0),
 degree_topic_ids uuid[] not null default array[]::uuid[],
 skipped_turns smallint not null default 0 check(skipped_turns>=0),
 sbugbata_shield_until timestamptz, smarmellata_shield_until timestamptz,
 joined_at timestamptz not null default now(), primary key(game_id,user_id), unique(game_id,seat)
);
create table if not exists public.jumanji_board_spaces (
 space_index smallint primary key check(space_index between 0 and 47),
 space_type text not null check(space_type in('start','degree','aura_gain','aura_loss','tool_gain','tool_loss','pack_price','riddle','sbugbata','smarmellata','shield','advance','retreat','mystery')),
 title text not null, description text not null,
 config jsonb not null default '{}'::jsonb check(jsonb_typeof(config)='object'), active boolean not null default true
);
create table if not exists public.jumanji_riddles (
 id uuid primary key default gen_random_uuid(), riddle_text text not null,
 options jsonb not null check(jsonb_typeof(options)='array' and jsonb_array_length(options)=4),
 answer_index smallint not null check(answer_index between 0 and 3), explanation text not null,
 difficulty text not null default 'difficile' check(difficulty in('difficile','molto difficile')),
 active boolean not null default true, created_at timestamptz not null default now()
);
create table if not exists public.jumanji_turns (
 id uuid primary key default gen_random_uuid(), game_id uuid not null references public.jumanji_games(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 turn_no integer not null check(turn_no>0), dice_roll smallint not null check(dice_roll between 0 and 6),
 position_before smallint not null check(position_before between 0 and 47),
 position_after smallint check(position_after between 0 and 47), space_index smallint, space_type text not null,
 topic_id uuid references public.challenge_topics(id) on delete set null,
 question_id uuid references public.challenge_questions(id) on delete set null,
 riddle_id uuid references public.jumanji_riddles(id) on delete set null,
 status text not null default 'completed' check(status in('pending','completed')),
 is_correct boolean, result jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 completed_at timestamptz, unique(game_id,turn_no)
);
create table if not exists public.jumanji_effects (
 id uuid primary key default gen_random_uuid(), game_id uuid not null references public.jumanji_games(id) on delete cascade,
 turn_id uuid not null references public.jumanji_turns(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 effect_key text not null, effect_type text not null, amount integer not null default 0,
 metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 unique(turn_id,effect_key)
);
create table if not exists private.jumanji_pack_price_modifiers (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
 game_id uuid not null references public.jumanji_games(id) on delete cascade,
 turn_id uuid not null references public.jumanji_turns(id) on delete cascade,
 multiplier numeric(6,3) not null check(multiplier>1 and multiplier<=3),
 created_at timestamptz not null default now(), expires_at timestamptz not null check(expires_at>created_at)
);
create index if not exists jumanji_games_status_created_idx on public.jumanji_games(status,created_at desc);
create index if not exists jumanji_players_user_game_idx on public.jumanji_players(user_id,game_id);
create index if not exists jumanji_turns_game_status_idx on public.jumanji_turns(game_id,status,turn_no desc);
create index if not exists jumanji_effects_user_created_idx on public.jumanji_effects(user_id,created_at desc);
create index if not exists jumanji_pack_modifiers_user_expiry_idx on private.jumanji_pack_price_modifiers(user_id,expires_at);
alter table public.jumanji_games enable row level security;
alter table public.jumanji_players enable row level security;
alter table public.jumanji_board_spaces enable row level security;
alter table public.jumanji_riddles enable row level security;
alter table public.jumanji_turns enable row level security;
alter table public.jumanji_effects enable row level security;
alter table private.jumanji_pack_price_modifiers enable row level security;
revoke all on public.jumanji_games,public.jumanji_players,public.jumanji_board_spaces,public.jumanji_riddles,public.jumanji_turns,public.jumanji_effects from public,anon,authenticated;
revoke all on private.jumanji_pack_price_modifiers from public,anon,authenticated;

insert into public.jumanji_board_spaces(space_index,space_type,title,description,config)
values
(0,'start','Partenza','Il viaggio comincia. Per ora il tabellone ti lascia passare.','{}'::jsonb),
(1,'degree','Laurea della Giungla','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(2,'aura_gain','Tesoro ritrovato','Il tabellone ti ricompensa con Aura.','{"min":5,"max":15}'::jsonb),
(3,'degree','Esame a sorpresa','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(4,'tool_gain','Dono della foresta','Ottieni uno strumento casuale da Strumentopoli.','{}'::jsonb),
(5,'degree','Cattedra maledetta','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(6,'pack_price','Mercante della giungla','Le prossime bustine ti costeranno di più per un periodo limitato.','{"multiplier":1.5,"hours":6}'::jsonb),
(7,'degree','Orale senza appello','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(8,'riddle','La porta degli enigmi','Risolvi un indovinello prima che la giungla si accorga di te.','{}'::jsonb),
(9,'degree','Appello straordinario','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(10,'aura_loss','Tassa del guardiano','La giungla pretende un tributo in Aura.','{"min":4,"max":12}'::jsonb),
(11,'degree','Il professore invisibile','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(12,'tool_gain','Baule abbandonato','Trovi uno strumentopolo casuale.','{}'::jsonb),
(13,'degree','Laurea sotto pressione','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(14,'sbugbata','Sbugbata finale','Subisci una Sbugbata finale singola: il colpo riguarda soltanto la tua classifica.','{}'::jsonb),
(15,'degree','Esame nella nebbia','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(16,'shield','Santuario antico','Ottieni uno scudo temporaneo contro Sbugbata e Smarmellata di JumanJi.','{"hours":72}'::jsonb),
(17,'degree','La prova del custode','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(18,'aura_gain','Fonte di Aura','La foresta ti restituisce punti Aura.','{"min":5,"max":15}'::jsonb),
(19,'degree','L''esame impossibile','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(20,'tool_loss','Furto nella notte','Perdi uno strumento casuale tra quelli ancora inutilizzati.','{}'::jsonb),
(21,'degree','Laurea perduta','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(22,'pack_price','Prezzi impazziti','Le bustine aumentano temporaneamente di prezzo per te.','{"multiplier":1.5,"hours":6}'::jsonb),
(23,'degree','Il docente severo','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(24,'riddle','La stanza delle ombre','Risolvi l''indovinello per uscire dalla stanza.','{}'::jsonb),
(25,'degree','Sessione straordinaria','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(26,'aura_gain','Borsa di studio','Guadagni Aura.','{"min":5,"max":15}'::jsonb),
(27,'degree','Esame di sopravvivenza','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(28,'tool_gain','Cassa del viaggiatore','Trovi uno strumentopolo casuale.','{}'::jsonb),
(29,'degree','Laurea nella giungla','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(30,'sbugbata','Sbugbata finale','Una Sbugbata finale personale colpisce soltanto la tua classifica.','{}'::jsonb),
(31,'degree','Il quiz del tempio','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(32,'advance','Liana benedetta','La liana ti trascina avanti di tre caselle.','{"steps":3}'::jsonb),
(33,'degree','Esame del tempio','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(34,'aura_loss','Pedaggio del ponte','Paghi un pedaggio in Aura.','{"min":4,"max":12}'::jsonb),
(35,'degree','La prova del labirinto','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(36,'tool_loss','Baule inghiottito','La giungla si prende uno strumento inutilizzato.','{}'::jsonb),
(37,'degree','Esame conclusivo','Una domanda difficile: conquista una laurea nell''argomento estratto.','{}'::jsonb),
(38,'pack_price','Mercato nero delle bustine','Le bustine aumentano temporaneamente di prezzo per te.','{"multiplier":1.5,"hours":6}'::jsonb),
(39,'mystery','La casella imprevedibile','Un evento casuale può portarti fortuna o sfortuna.','{}'::jsonb),
(40,'riddle','La sfinge di JumanJi','Rispondi all''indovinello e guadagna la via d''uscita.','{}'::jsonb),
(41,'smarmellata','Smarmellata','Una tua scommessa aperta viene scelta a caso e smarmellata, se possibile.','{}'::jsonb),
(42,'aura_gain','Tesoro nascosto','Guadagni Aura.','{"min":5,"max":15}'::jsonb),
(43,'retreat','Sabbie mobili','Scivoli indietro di due caselle.','{"steps":2}'::jsonb),
(44,'pack_price','Inflazione selvaggia','Le bustine aumentano temporaneamente di prezzo per te.','{"multiplier":1.5,"hours":6}'::jsonb),
(45,'sbugbata','Sbugbata finale','Subisci una Sbugbata finale personale sulla classifica.','{}'::jsonb),
(46,'aura_loss','Tributo al guardiano','La giungla richiede Aura.','{"min":4,"max":12}'::jsonb),
(47,'smarmellata','Smarmellata','Una tua scommessa a caso può essere annullata e rimborsata.','{}'::jsonb)
on conflict(space_index) do update set space_type=excluded.space_type,title=excluded.title,description=excluded.description,config=excluded.config,active=true;
insert into public.jumanji_riddles(riddle_text,options,answer_index,explanation,difficulty)
values
('Hai tre interruttori fuori da una stanza chiusa e una lampadina dentro. Puoi entrare una sola volta. Come scopri quale interruttore accende la lampadina?','["Accendi il primo e basta","Accendi il primo per qualche minuto, spegnilo, accendi il secondo ed entra: luce = secondo, calda = primo, fredda e spenta = terzo","Accendi tutti e tre insieme","Non è possibile"]'::jsonb,1,'Il calore distingue il primo interruttore da quello mai acceso; la luce distingue il secondo.','difficile'),
('Un esploratore deve attraversare un ponte di notte con una torcia. Passano al massimo due persone e la torcia è indispensabile. I tempi sono 1, 2, 7 e 10 minuti. Qual è il tempo minimo per far passare tutti?','["17 minuti","19 minuti","20 minuti","21 minuti"]'::jsonb,0,'La strategia ottimale richiede 17 minuti: 1 e 2 attraversano, 1 torna, 7 e 10 attraversano, 2 torna, 1 e 2 attraversano.','difficile'),
('In una stanza ci sono cinque candele accese. Una folata ne spegne due. Quante candele restano alla fine, dopo che le altre si sono consumate?','["Tre","Cinque","Due","Zero"]'::jsonb,2,'Le tre candele rimaste accese si consumano; quelle spente restano, quindi ne restano due.','difficile'),
('Un prigioniero vede due porte: una conduce alla libertà, l''altra a una trappola. Due guardiani conoscono la verità: uno mente sempre e uno dice sempre il vero. Può fare una sola domanda a un solo guardiano. Cosa chiede?','["Qual è la porta giusta?","Quale porta indicherebbe l''altro guardiano come via di libertà? Poi sceglie l''altra","Sei il bugiardo?","Entrambi i guardiani conoscono la porta?"]'::jsonb,1,'Entrambi indicano la porta sbagliata alla domanda su cosa direbbe l''altro; bisogna scegliere l''opposta.','difficile'),
('Un numero di due cifre ha somma delle cifre 9. Invertendo le cifre, il numero aumenta di 27. Qual è il numero?','["36","45","54","63"]'::jsonb,0,'Le cifre sono 3 e 6: il numero è 36 e il suo inverso 63, che è maggiore di 27.','difficile'),
('Un uomo guarda un ritratto e dice: «Non ho fratelli né sorelle, ma il padre di quell''uomo è il figlio di mio padre». Chi è nel ritratto?','["Suo padre","Suo figlio","Lui stesso","Suo nipote"]'::jsonb,1,'Il figlio di mio padre è lui stesso: il padre del ritratto è l''uomo che parla.','difficile'),
('Hai otto monete identiche all''aspetto; una è più pesante. Con una bilancia a due piatti, qual è il minimo numero di pesate per individuarla?','["Una","Due","Tre","Quattro"]'::jsonb,1,'Con due pesate si possono distinguere otto possibilità: prima tre contro tre, poi una contro una nel gruppo sospetto.','difficile'),
('Un orologio impiega 5 secondi per battere 6 rintocchi. Quanto impiega per batterne 12, mantenendo lo stesso intervallo?','["10 secondi","11 secondi","12 secondi","15 secondi"]'::jsonb,1,'Sei rintocchi creano cinque intervalli: ogni intervallo dura un secondo. Dodici rintocchi hanno undici intervalli.','difficile'),
('Un contadino deve portare oltre il fiume una volpe, una gallina e un sacco di grano. La barca trasporta lui e un solo elemento. Cosa porta per primo?','["Il grano","La volpe","La gallina","Qualunque elemento"]'::jsonb,2,'Porta la gallina, poi la volpe e ritorna con la gallina; porta il grano, poi torna a prendere la gallina.','difficile'),
('Una stanza ha quattro angoli. In ogni angolo siede un gatto. Ogni gatto vede tre gatti. Quanti gatti ci sono?','["4","8","12","16"]'::jsonb,0,'Ci sono quattro gatti, uno per angolo; ciascuno vede gli altri tre.','difficile'),
('Quale numero completa la sequenza: 1, 11, 21, 1211, 111221, ...?','["312211","212211","131122","111321"]'::jsonb,0,'La sequenza descrive il termine precedente: 111221 si legge tre 1, due 2, un 1, quindi 312211.','difficile'),
('Hai due corde che bruciano ciascuna in un''ora, ma in modo irregolare. Come misuri 45 minuti?','["Accendi una corda a entrambe le estremità e l''altra a una; quando la prima finisce, accendi l''altra estremità della seconda","Accendi entrambe a una sola estremità","Taglia una corda a metà","Non si può"]'::jsonb,0,'La prima corda finisce in 30 minuti. La seconda, accesa anche dall''altra estremità, termina nei 15 minuti successivi.','difficile'),
('Un codice ha tre cifre. 682: una cifra è corretta e al posto giusto. 614: una cifra è corretta ma al posto sbagliato. 206: due cifre corrette ma entrambe al posto sbagliato. 738: nessuna è corretta. 780: una cifra è corretta ma al posto sbagliato. Qual è il codice?','["042","062","204","420"]'::jsonb,0,'738 esclude 7,3,8. Da 780 resta 0 ma non in terza posizione; 206 dà 0 e 2 mal posizionati. 682 colloca 2 al terzo posto; 614 lascia 4 al secondo e 0 al primo: 042.','difficile'),
('Un cassetto contiene calzini neri e blu, mescolati al buio. Quanti calzini devi prendere per essere certo di avere una coppia dello stesso colore?','["2","3","4","5"]'::jsonb,1,'Con due colori, il terzo calzino garantisce una coppia dello stesso colore.','difficile'),
('Due padri e due figli vanno a pescare. Ognuno pesca un pesce, ma in totale i pesci sono soltanto tre. Com''è possibile?','["Uno dei pesci era già nel secchio","Sono nonno, padre e figlio","Un uomo non pesca davvero","Uno dei padri pesca due volte"]'::jsonb,1,'Sono tre persone: un nonno, suo figlio e il nipote. Il padre è anche figlio del nonno.','difficile'),
('Hai un recipiente da 5 litri e uno da 3 litri, senza tacche. Come misuri esattamente 4 litri?','["Riempi 5, versa nel 3; svuota il 3, trasferisci i 2 rimasti, poi riempi 5 e versa un litro nel 3","Riempi il 3 due volte","Riempi entrambi e somma","Non è possibile"]'::jsonb,0,'La sequenza lascia 2 litri nel recipiente grande, poi lo riempi e trasferisci quanto serve per portare il piccolo a 3: restano 4 nel grande.','difficile'),
('Cento porte sono inizialmente chiuse. La prima persona cambia lo stato di tutte; la seconda di ogni seconda porta; la terza di ogni terza porta e così via fino alla centesima. Quante porte restano aperte?','["5","9","10","50"]'::jsonb,2,'Restano aperte solo le porte con un numero quadrato perfetto, perché hanno un numero dispari di divisori: da 1² a 10² sono dieci.','difficile'),
('In un torneo a eliminazione diretta partecipano 64 squadre. Quante partite servono per determinare il vincitore?','["32","63","64","128"]'::jsonb,1,'Ogni partita elimina una squadra: per passare da 64 squadre a una ne vanno eliminate 63.','difficile'),
('Una famiglia ha due genitori e sei figli. Ogni figlio ha una sorella. Quante persone compongono la famiglia?','["8","9","14","16"]'::jsonb,1,'I sei figli condividono la stessa sorella: due genitori più sette figli, nove persone.','difficile'),
('Un treno elettrico viaggia verso nord e il vento soffia verso sud. In quale direzione va il fumo?','["Nord","Sud","Est","Non c''è fumo"]'::jsonb,3,'Un treno elettrico non produce fumo.','difficile'),
('Un libro e una penna costano insieme 1,10 euro. Il libro costa un euro più della penna. Quanto costa la penna?','["0,05 euro","0,10 euro","0,15 euro","0,20 euro"]'::jsonb,0,'La penna costa 0,05 euro e il libro 1,05: la differenza è un euro e la somma è 1,10.','difficile'),
('Un medico consegna tre pillole e dice di prenderne una ogni mezz''ora. In quanto tempo le assumi tutte?','["30 minuti","60 minuti","90 minuti","120 minuti"]'::jsonb,1,'La prima si prende subito, la seconda dopo 30 minuti, la terza dopo 60.','difficile'),
('In una gara superi il concorrente che si trova al secondo posto. In quale posizione ti trovi?','["Primo","Secondo","Terzo","Ultimo"]'::jsonb,1,'Prendendo il posto del secondo, diventi secondo.','difficile'),
('Una botte piena pesa 60 kg. Vuota pesa 10 kg. Quanto pesa la botte con metà del contenuto iniziale?','["25 kg","30 kg","35 kg","40 kg"]'::jsonb,2,'Il contenuto pesa 50 kg; metà contenuto pesa 25 kg, più 10 kg della botte: 35 kg.','difficile'),
('Un pastore ha 17 pecore. Tutte tranne 9 scappano. Quante restano?','["8","9","17","0"]'::jsonb,1,'Tutte tranne nove significa che nove restano.','difficile'),
('Una scala di corda pende da una nave. I pioli distano 30 cm e il mare sale di 60 cm. Quanti pioli in più vengono sommersi?','["Due","Tre","Quattro","Nessuno, la nave sale con il mare"]'::jsonb,3,'La nave galleggia: alzandosi con il livello del mare, la parte immersa della scala non cambia.','difficile'),
('Un numero moltiplicato per sé stesso dà 144. Quali sono le due soluzioni intere?','["12 e 12","12 e -12","6 e 24","-6 e -24"]'::jsonb,1,'Sia 12 sia -12, elevati al quadrato, danno 144.','difficile'),
('Cinque macchine producono cinque oggetti in cinque minuti. Quanto impiegano cento macchine per produrre cento oggetti allo stesso ritmo?','["5 minuti","20 minuti","100 minuti","500 minuti"]'::jsonb,0,'Ogni macchina produce un oggetto in cinque minuti; cento macchine lavorano in parallelo.','difficile'),
('Un uomo cade da un edificio di venti piani e non si fa nulla. Come è possibile?','["È caduto dal piano terra","È caduto dal primo gradino","L''edificio era in costruzione","Aveva un paracadute"]'::jsonb,0,'È caduto dal piano terra: la frase non dice che sia caduto da un piano alto.','difficile'),
('Tre scatole sono etichettate «mele», «arance» e «misto». Tutte le etichette sono sbagliate. Puoi estrarre un solo frutto da una scatola senza guardare dentro. Da quale scatola devi estrarlo per identificare tutte e tre?','["Dalla scatola «mele»","Dalla scatola «arance»","Dalla scatola «misto»","Da qualunque scatola"]'::jsonb,2,'Poiché tutte le etichette sono errate, la scatola «misto» contiene un solo tipo di frutto. Il frutto estratto identifica quella scatola; le altre due si deducono per esclusione.','difficile');

alter table public.bet_transactions drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions add constraint bet_transactions_transaction_type_check check(transaction_type=any(array[
 'welcome','wager','payout','refund','ability_purchase','dignita_refund','wheel_reward','wheel_gift',
 'challenge_game','challenge_reward','card_burn','market_bid','market_bid_refund','market_sale',
 'bingo_entry','bingo_prize','bingo_refund','collectible_pack_purchase','admin_adjustment',
 'community_recommendation_reward','jumanji_reward','jumanji_penalty'
]::text[]));

create or replace function private.jumanji_change_aura(p_user_id uuid,p_delta integer,p_note text)
returns integer language plpgsql security definer set search_path=''
as $function$
declare v_balance integer; v_actual integer;
begin
 if p_user_id is null or p_delta is null then raise exception 'Variazione Aura non valida.'; end if;
 select w.balance into v_balance from public.bet_wallets w where w.user_id=p_user_id for update;
 if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
 v_actual:=case when p_delta<0 then greatest(p_delta,-v_balance) else p_delta end;
 if v_actual=0 then return 0; end if;
 update public.bet_wallets set balance=balance+v_actual,updated_at=pg_catalog.now() where user_id=p_user_id;
 insert into public.bet_transactions(user_id,amount,transaction_type,note)
 values(p_user_id,v_actual,case when v_actual>0 then 'jumanji_reward' else 'jumanji_penalty' end,coalesce(p_note,'Effetto JumanJi'));
 return v_actual;
end;
$function$;

create or replace function private.jumanji_advance_turn(p_game_id uuid,p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_player public.jumanji_players%rowtype; v_next_user uuid;
begin
 select * into v_player from public.jumanji_players where game_id=p_game_id and user_id=p_user_id for update;
 if not found then raise exception 'Giocatore JumanJi non trovato.'; end if;
 if cardinality(v_player.degree_topic_ids)>=6 and v_player.steps_total>=48 then
  update public.jumanji_games set status='completed',winner_user_id=p_user_id,current_turn_user_id=null,completed_at=pg_catalog.now() where id=p_game_id;
  return pg_catalog.jsonb_build_object('completed',true,'winner_user_id',p_user_id);
 end if;
 select p.user_id into v_next_user from public.jumanji_players p where p.game_id=p_game_id and p.seat>v_player.seat order by p.seat limit 1;
 if v_next_user is null then select p.user_id into v_next_user from public.jumanji_players p where p.game_id=p_game_id order by p.seat limit 1; end if;
 update public.jumanji_games set current_turn_user_id=v_next_user where id=p_game_id;
 return pg_catalog.jsonb_build_object('completed',false,'next_user_id',v_next_user);
end;
$function$;

create or replace function public.jumanji_get_lobby()
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid();
begin
 if v_user_id is null then raise exception 'Devi accedere a JumanJi.'; end if;
 return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'id',g.id,'status',g.status,'created_by',g.created_by,'creator_name',coalesce(p.username,p.display_name,'Topolone'),
   'max_players',g.max_players,'player_count',(select count(*) from public.jumanji_players jp where jp.game_id=g.id),
   'created_at',g.created_at) order by g.created_at desc)
  from public.jumanji_games g join public.profiles p on p.id=g.created_by where g.status='lobby'),'[]'::jsonb);
end;
$function$;

create or replace function public.jumanji_get_state(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid(); v_game public.jumanji_games%rowtype;
begin
 if v_user_id is null then raise exception 'Devi accedere a JumanJi.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id;
 if not found then raise exception 'Partita JumanJi non trovata.'; end if;
 if not exists(select 1 from public.jumanji_players p where p.game_id=p_game_id and p.user_id=v_user_id) then
  raise exception 'Non partecipi a questa partita.' using errcode='42501';
 end if;
 return pg_catalog.jsonb_build_object(
  'game',pg_catalog.jsonb_build_object('id',v_game.id,'status',v_game.status,'created_by',v_game.created_by,
   'max_players',v_game.max_players,'current_turn_user_id',v_game.current_turn_user_id,'turn_no',v_game.turn_no,
   'winner_user_id',v_game.winner_user_id,'created_at',v_game.created_at,'started_at',v_game.started_at,'completed_at',v_game.completed_at),
  'players',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'user_id',p.user_id,'username',p.username,'seat',p.seat,'position',p.board_position,'steps_total',p.steps_total,
    'degrees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',t.id,'title',t.title) order by t.title)
      from public.challenge_topics t where t.id=any(p.degree_topic_ids)),'[]'::jsonb),
    'degree_count',cardinality(p.degree_topic_ids),'sbugbata_shield_until',p.sbugbata_shield_until,
    'smarmellata_shield_until',p.smarmellata_shield_until,'is_current_turn',p.user_id=v_game.current_turn_user_id
   ) order by p.seat) from public.jumanji_players p where p.game_id=p_game_id),'[]'::jsonb),
  'board',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('index',b.space_index,'type',b.space_type,'title',b.title,'description',b.description)
    order by b.space_index) from public.jumanji_board_spaces b where b.active),'[]'::jsonb),
  'pending',(select pg_catalog.jsonb_build_object('turn_id',tr.id,'turn_no',tr.turn_no,'space_index',tr.space_index,
    'space_type',tr.space_type,'topic_id',tr.topic_id,'topic_title',ct.title,'question_id',tr.question_id,
    'prompt',coalesce(cq.prompt,rd.riddle_text),'options',coalesce(cq.options,rd.options),'difficulty',coalesce(cq.difficulty,rd.difficulty))
   from public.jumanji_turns tr left join public.challenge_questions cq on cq.id=tr.question_id
    left join public.challenge_topics ct on ct.id=tr.topic_id left join public.jumanji_riddles rd on rd.id=tr.riddle_id
   where tr.game_id=p_game_id and tr.user_id=v_game.current_turn_user_id and tr.status='pending' order by tr.turn_no desc limit 1),
  'my_user_id',v_user_id);
end;
$function$;

create or replace function public.jumanji_create_game(p_max_players smallint default 4)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid(); v_game_id uuid; v_username text;
begin
 if v_user_id is null then raise exception 'Devi accedere per creare una partita.'; end if;
 if p_max_players not between 1 and 8 then raise exception 'Numero giocatori non valido.'; end if;
 select coalesce(p.username,p.display_name,'Topolone') into v_username from public.profiles p where p.id=v_user_id;
 if not found then raise exception 'Profilo giocatore non trovato.'; end if;
 insert into public.jumanji_games(created_by,max_players) values(v_user_id,p_max_players) returning id into v_game_id;
 insert into public.jumanji_players(game_id,user_id,seat,username) values(v_game_id,v_user_id,1,v_username);
 return v_game_id;
end;
$function$;

create or replace function public.jumanji_join_game(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid(); v_game public.jumanji_games%rowtype; v_count integer; v_username text;
begin
 if v_user_id is null then raise exception 'Devi accedere per entrare in una partita.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id for update;
 if not found or v_game.status<>'lobby' then raise exception 'Questa partita non è disponibile.'; end if;
 if exists(select 1 from public.jumanji_players where game_id=p_game_id and user_id=v_user_id) then return public.jumanji_get_state(p_game_id); end if;
 select count(*) into v_count from public.jumanji_players where game_id=p_game_id;
 if v_count>=v_game.max_players then raise exception 'La partita è già al completo.'; end if;
 select coalesce(p.username,p.display_name,'Topolone') into v_username from public.profiles p where p.id=v_user_id;
 if not found then raise exception 'Profilo giocatore non trovato.'; end if;
 insert into public.jumanji_players(game_id,user_id,seat,username) values(p_game_id,v_user_id,v_count+1,v_username);
 return public.jumanji_get_state(p_game_id);
end;
$function$;

create or replace function public.jumanji_start_game(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_game public.jumanji_games%rowtype; v_first_user uuid;
begin
 if auth.uid() is null then raise exception 'Devi accedere per iniziare.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id for update;
 if not found or v_game.created_by<>auth.uid() then raise exception 'Solo chi ha creato la partita può avviarla.'; end if;
 if v_game.status<>'lobby' then raise exception 'La partita è già stata avviata.'; end if;
 select user_id into v_first_user from public.jumanji_players where game_id=p_game_id order by seat limit 1;
 if v_first_user is null then raise exception 'La partita non ha partecipanti.'; end if;
 update public.jumanji_games set status='active',started_at=pg_catalog.now(),current_turn_user_id=v_first_user where id=p_game_id;
 return public.jumanji_get_state(p_game_id);
end;
$function$;

create or replace function public.jumanji_roll_dice(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
 v_user_id uuid:=auth.uid(); v_game public.jumanji_games%rowtype; v_player public.jumanji_players%rowtype;
 v_space public.jumanji_board_spaces%rowtype; v_turn public.jumanji_turns%rowtype;
 v_turn_no integer; v_die integer; v_before integer; v_steps integer; v_position integer;
 v_topic_id uuid; v_topic_title text; v_question_id uuid; v_riddle_id uuid;
 v_prompt text; v_options jsonb; v_amount integer:=0; v_actual integer:=0;
 v_tool_code text; v_tool_name text; v_tool_id uuid; v_bet record;
 v_points integer:=0; v_blocked boolean:=false; v_message text:=''; v_event jsonb:='{}'::jsonb;
begin
 if v_user_id is null then raise exception 'Devi accedere per lanciare il dado.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id for update;
 if not found or v_game.status<>'active' then raise exception 'La partita non è in corso.'; end if;
 if v_game.current_turn_user_id<>v_user_id then raise exception 'Non è il tuo turno.'; end if;
 select * into v_player from public.jumanji_players where game_id=p_game_id and user_id=v_user_id for update;
 if not found then raise exception 'Non partecipi a questa partita.'; end if;
 if exists(select 1 from public.jumanji_turns t where t.game_id=p_game_id and t.user_id=v_user_id and t.status='pending') then
  raise exception 'Devi prima rispondere alla prova in sospeso.';
 end if;
 v_turn_no:=v_game.turn_no+1; update public.jumanji_games set turn_no=v_turn_no where id=p_game_id;
 if v_player.skipped_turns>0 then
  update public.jumanji_players set skipped_turns=skipped_turns-1 where game_id=p_game_id and user_id=v_user_id;
  insert into public.jumanji_turns(game_id,user_id,turn_no,dice_roll,position_before,position_after,space_type,status,result,completed_at)
   values(p_game_id,v_user_id,v_turn_no,0,v_player.board_position,v_player.board_position,'skip','completed','{"skipped":true}'::jsonb,pg_catalog.now());
  perform private.jumanji_advance_turn(p_game_id,v_user_id);
  return pg_catalog.jsonb_build_object('event',pg_catalog.jsonb_build_object('type','skip','message','La giungla ti trattiene: perdi questo turno.'),'state',public.jumanji_get_state(p_game_id));
 end if;
 v_die:=1+pg_catalog.floor(pg_catalog.random()*6)::integer;
 v_before:=v_player.board_position; v_steps:=v_player.steps_total+v_die; v_position:=mod(v_steps,48);
 update public.jumanji_players set board_position=v_position,steps_total=v_steps where game_id=p_game_id and user_id=v_user_id;
 select * into v_space from public.jumanji_board_spaces where space_index=v_position and active=true;
 if not found then raise exception 'La casella del tabellone non è configurata.'; end if;

 if v_space.space_type='degree' then
  select t.id,t.title into v_topic_id,v_topic_title from public.challenge_topics t
   where t.active=true and (select count(*) from public.challenge_questions q where q.topic_id=t.id)=100
    and not (t.id=any(v_player.degree_topic_ids) and cardinality(v_player.degree_topic_ids)>0)
   order by pg_catalog.random() limit 1;
  if v_topic_id is null then
   select t.id,t.title into v_topic_id,v_topic_title from public.challenge_topics t
    where t.active=true and (select count(*) from public.challenge_questions q where q.topic_id=t.id)=100
    order by pg_catalog.random() limit 1;
  end if;
  if v_topic_id is null then raise exception 'Non ci sono argomenti Sfida con 100 domande complete.'; end if;
  select q.id,q.prompt,q.options into v_question_id,v_prompt,v_options from public.challenge_questions q
   where q.topic_id=v_topic_id and q.difficulty in('difficile','molto difficile')
    and not exists(select 1 from public.jumanji_turns old where old.game_id=p_game_id and old.question_id=q.id)
   order by pg_catalog.random() limit 1;
  if v_question_id is null then
   select q.id,q.prompt,q.options into v_question_id,v_prompt,v_options from public.challenge_questions q
    where q.topic_id=v_topic_id and not exists(select 1 from public.jumanji_turns old where old.game_id=p_game_id and old.question_id=q.id)
    order by case q.difficulty when 'molto difficile' then 0 when 'difficile' then 1 else 2 end,pg_catalog.random() limit 1;
  end if;
  if v_question_id is null then raise exception 'Non restano domande disponibili per questo argomento.'; end if;
  insert into public.jumanji_turns(game_id,user_id,turn_no,dice_roll,position_before,position_after,space_index,space_type,topic_id,question_id,status,result)
   values(p_game_id,v_user_id,v_turn_no,v_die,v_before,v_position,v_position,'degree',v_topic_id,v_question_id,'pending',pg_catalog.jsonb_build_object('topic_title',v_topic_title))
   returning * into v_turn;
  return pg_catalog.jsonb_build_object('event',pg_catalog.jsonb_build_object('type','degree','message','Prova di laurea: rispondi correttamente per ottenere il titolo.'),'dice',v_die,'state',public.jumanji_get_state(p_game_id));
 elsif v_space.space_type='riddle' then
  select r.id,r.riddle_text,r.options into v_riddle_id,v_prompt,v_options from public.jumanji_riddles r where r.active order by pg_catalog.random() limit 1;
  if v_riddle_id is null then raise exception 'Non ci sono indovinelli attivi.'; end if;
  insert into public.jumanji_turns(game_id,user_id,turn_no,dice_roll,position_before,position_after,space_index,space_type,riddle_id,status,result)
   values(p_game_id,v_user_id,v_turn_no,v_die,v_before,v_position,v_position,'riddle',v_riddle_id,'pending','{}'::jsonb) returning * into v_turn;
  return pg_catalog.jsonb_build_object('event',pg_catalog.jsonb_build_object('type','riddle','message','Un enigma blocca il cammino. Risolvilo per proseguire.'),'dice',v_die,'state',public.jumanji_get_state(p_game_id));
 end if;

 insert into public.jumanji_turns(game_id,user_id,turn_no,dice_roll,position_before,position_after,space_index,space_type,status,result,completed_at)
  values(p_game_id,v_user_id,v_turn_no,v_die,v_before,v_position,v_position,v_space.space_type,'completed','{}'::jsonb,pg_catalog.now()) returning * into v_turn;

 case v_space.space_type
 when 'aura_gain' then
  v_amount:=coalesce((v_space.config->>'min')::integer,5)+pg_catalog.floor(pg_catalog.random()*(coalesce((v_space.config->>'max')::integer,15)-coalesce((v_space.config->>'min')::integer,5)+1))::integer;
  v_actual:=private.jumanji_change_aura(v_user_id,v_amount,'JumanJi: premio Aura');
  v_event:=pg_catalog.jsonb_build_object('type','aura_gain','amount',v_actual,'message','Hai trovato un tesoro Aura.');
 when 'aura_loss' then
  v_amount:=coalesce((v_space.config->>'min')::integer,4)+pg_catalog.floor(pg_catalog.random()*(coalesce((v_space.config->>'max')::integer,12)-coalesce((v_space.config->>'min')::integer,4)+1))::integer;
  v_actual:=private.jumanji_change_aura(v_user_id,-v_amount,'JumanJi: tributo della giungla');
  v_event:=pg_catalog.jsonb_build_object('type','aura_loss','amount',v_actual,'message','La giungla ha riscosso il suo tributo.');
 when 'tool_gain' then
  select a.code,a.name into v_tool_code,v_tool_name from public.ability_catalog a order by pg_catalog.random() limit 1;
  if v_tool_code is null then raise exception 'Strumentopoli non contiene strumenti disponibili.'; end if;
  insert into public.user_abilities(user_id,ability_code,status,remaining_uses) values(v_user_id,v_tool_code,'purchased',1) returning id into v_tool_id;
  v_event:=pg_catalog.jsonb_build_object('type','tool_gain','ability_code',v_tool_code,'name',v_tool_name,'message','Hai trovato uno strumentopolo.');
 when 'tool_loss' then
  select ua.id,ua.ability_code,ac.name into v_tool_id,v_tool_code,v_tool_name
   from public.user_abilities ua join public.ability_catalog ac on ac.code=ua.ability_code
   where ua.user_id=v_user_id and ua.status='purchased' order by pg_catalog.random() limit 1 for update of ua;
  if v_tool_id is null then
   v_actual:=private.jumanji_change_aura(v_user_id,-5,'JumanJi: inventario vuoto, tributo alternativo');
   v_event:=pg_catalog.jsonb_build_object('type','tool_loss_fallback','amount',v_actual,'message','Non avevi strumenti inutilizzati: la giungla si prende Aura.');
  else
   update public.user_abilities set status='used',used_at=pg_catalog.now(),remaining_uses=0 where id=v_tool_id and user_id=v_user_id;
   v_event:=pg_catalog.jsonb_build_object('type','tool_loss','ability_code',v_tool_code,'name',v_tool_name,'message','La giungla ti ha sottratto uno strumento.');
  end if;
 when 'pack_price' then
  insert into private.jumanji_pack_price_modifiers(user_id,game_id,turn_id,multiplier,expires_at)
   values(v_user_id,p_game_id,v_turn.id,coalesce((v_space.config->>'multiplier')::numeric,1.5),pg_catalog.now()+make_interval(hours=>coalesce((v_space.config->>'hours')::integer,6)));
  v_event:=pg_catalog.jsonb_build_object('type','pack_price','multiplier',coalesce((v_space.config->>'multiplier')::numeric,1.5),
   'expires_at',pg_catalog.now()+make_interval(hours=>coalesce((v_space.config->>'hours')::integer,6)),'message','Le tue prossime bustine costeranno di più per sei ore.');
 when 'sbugbata' then
  if v_player.sbugbata_shield_until>pg_catalog.now() then
   update public.jumanji_players set sbugbata_shield_until=null where game_id=p_game_id and user_id=v_user_id;
   v_blocked:=true; v_message:='Lo scudo JumanJi ha respinto la Sbugbata.';
  elsif exists(select 1 from public.ability_effect_log l where l.target_user_id=v_user_id and l.ability_code='sbugbata_finale' and l.created_at>pg_catalog.now()-interval '3 days') then
   v_blocked:=true; v_message:='Lo scudo automatico di tre giorni ha respinto la Sbugbata.';
  elsif private.consume_non_e_dignitoso(v_user_id) then
   v_blocked:=true; v_message:='Non è dignitoso ha respinto la Sbugbata.';
   perform private.notify_ability_attack(v_user_id,'sbugbata_finale',true);
  else
   select coalesce(lb.total_points,0) into v_points from public.leaderboard lb where lb.user_id=v_user_id for update;
   if not found then v_points:=0; end if;
   v_amount:=ceil(v_points::numeric/2)::integer;
   if v_amount>0 then
    insert into public.bonus_adjustments(user_id,points,note,created_by) values(v_user_id,-v_amount,'JumanJi: Sbugbata finale singola su sé stessi',v_user_id);
    insert into public.ability_effect_log(ability_code,ability_instance_id,source_user_id,target_user_id,points_removed) values('sbugbata_finale',null,v_user_id,v_user_id,v_amount);
    perform private.notify_ability_attack(v_user_id,'sbugbata_finale',false);
   end if;
   v_message:=case when v_amount>0 then 'Sbugbata finale: persi '||v_amount||' punti classifica.' else 'La Sbugbata non trova punti da colpire.' end;
  end if;
  v_event:=pg_catalog.jsonb_build_object('type','sbugbata','blocked',v_blocked,'points_removed',case when v_blocked then 0 else v_amount end,'message',v_message);
 when 'smarmellata' then
  if v_player.smarmellata_shield_until>pg_catalog.now() then
   update public.jumanji_players set smarmellata_shield_until=null where game_id=p_game_id and user_id=v_user_id;
   v_blocked:=true; v_message:='Lo scudo JumanJi ha respinto la Smarmellata.';
  elsif exists(select 1 from private.smarmellata_shield_log l where l.target_user_id=v_user_id and l.created_at>pg_catalog.now()-interval '3 days') then
   v_blocked:=true; v_message:='Lo scudo automatico di tre giorni ha respinto la Smarmellata.';
  elsif private.consume_non_e_dignitoso(v_user_id) then
   v_blocked:=true; v_message:='Non è dignitoso ha respinto la Smarmellata.';
   perform private.notify_ability_attack(v_user_id,'smarmellata',true);
  else
   select e.id,e.bet_id,e.stake,b.title into v_bet
   from public.betting_entries e join public.betting_questions b on b.id=e.bet_id
   where e.user_id=v_user_id and e.voided=false and b.status='open' and b.closes_at>pg_catalog.now()
   order by pg_catalog.random() limit 1 for update of e,b;
   if v_bet.id is null then
    v_actual:=private.jumanji_change_aura(v_user_id,-3,'JumanJi: nessuna scommessa smarmellabile, malus alternativo');
    v_message:='Non avevi scommesse eleggibili: la giungla ti sottrae 3 Aura.';
    v_event:=pg_catalog.jsonb_build_object('type','smarmellata_fallback','amount',v_actual,'message',v_message);
   else
    update public.betting_entries set voided=true,voided_by=null,voided_at=pg_catalog.now(),is_winner=null,payout=stake where id=v_bet.id;
    update public.bet_wallets set balance=balance+v_bet.stake,updated_at=pg_catalog.now() where user_id=v_user_id;
    update public.leaderboard set total_points=greatest(0,total_points-v_bet.stake) where user_id=v_user_id;
    insert into public.bet_transactions(user_id,bet_id,amount,transaction_type,note)
     values(v_user_id,v_bet.bet_id,v_bet.stake,'refund','JumanJi: Smarmellata della scommessa "'||v_bet.title||'"');
    insert into private.smarmellata_shield_log(ability_instance_id,source_user_id,target_user_id) values(null,null,v_user_id);
    perform private.notify_ability_attack(v_user_id,'smarmellata',false);
    v_event:=pg_catalog.jsonb_build_object('type','smarmellata','bet_title',v_bet.title,'stake_refunded',v_bet.stake,
     'message','Smarmellata! La tua scommessa "'||v_bet.title||'" è stata annullata e rimborsata.');
   end if;
  end if;
  if v_event='{}'::jsonb then v_event:=pg_catalog.jsonb_build_object('type','smarmellata','blocked',v_blocked,'message',v_message); end if;
 when 'shield' then
  update public.jumanji_players set sbugbata_shield_until=pg_catalog.now()+make_interval(hours=>coalesce((v_space.config->>'hours')::integer,72)),
   smarmellata_shield_until=pg_catalog.now()+make_interval(hours=>coalesce((v_space.config->>'hours')::integer,72))
   where game_id=p_game_id and user_id=v_user_id;
  v_event:=pg_catalog.jsonb_build_object('type','shield','expires_at',pg_catalog.now()+make_interval(hours=>coalesce((v_space.config->>'hours')::integer,72)),
   'message','Hai ottenuto uno scudo per tre giorni contro gli effetti JumanJi.');
 when 'advance' then
  v_steps:=v_player.steps_total+coalesce((v_space.config->>'steps')::integer,3); v_position:=mod(v_steps,48);
  update public.jumanji_players set steps_total=v_steps,board_position=v_position where game_id=p_game_id and user_id=v_user_id;
  v_event:=pg_catalog.jsonb_build_object('type','advance','steps',3,'new_position',v_position,'message','Avanzi di tre caselle.');
 when 'retreat' then
  v_steps:=greatest(0,v_player.steps_total-coalesce((v_space.config->>'steps')::integer,2)); v_position:=mod(v_steps,48);
  update public.jumanji_players set steps_total=v_steps,board_position=v_position where game_id=p_game_id and user_id=v_user_id;
  v_event:=pg_catalog.jsonb_build_object('type','retreat','steps',2,'new_position',v_position,'message','Indietreggi di due caselle.');
 when 'mystery' then
  if pg_catalog.random()<0.5 then
   v_actual:=private.jumanji_change_aura(v_user_id,7,'JumanJi: imprevisto fortunato');
   v_event:=pg_catalog.jsonb_build_object('type','mystery','amount',v_actual,'message','Imprevisto fortunato: trovi 7 Aura.');
  else
   v_actual:=private.jumanji_change_aura(v_user_id,-7,'JumanJi: imprevisto sfortunato');
   v_event:=pg_catalog.jsonb_build_object('type','mystery','amount',v_actual,'message','Imprevisto sfortunato: perdi fino a 7 Aura.');
  end if;
 else
  v_event:=pg_catalog.jsonb_build_object('type',v_space.space_type,'message',v_space.description);
 end case;
 insert into public.jumanji_effects(game_id,turn_id,user_id,effect_key,effect_type,amount,metadata)
 values(p_game_id,v_turn.id,v_user_id,'landing',coalesce(v_event->>'type',v_space.space_type),
  coalesce((v_event->>'amount')::integer,coalesce((v_event->>'points_removed')::integer,0)),v_event)
 on conflict(turn_id,effect_key) do nothing;
 update public.jumanji_turns set result=v_event where id=v_turn.id;
 perform private.jumanji_advance_turn(p_game_id,v_user_id);
 return pg_catalog.jsonb_build_object('dice',v_die,'event',v_event,'state',public.jumanji_get_state(p_game_id));
end;
$function$;

create or replace function public.jumanji_answer(p_game_id uuid,p_selected_index smallint)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
 v_user_id uuid:=auth.uid(); v_game public.jumanji_games%rowtype; v_player public.jumanji_players%rowtype;
 v_turn public.jumanji_turns%rowtype; v_answer_index smallint; v_explanation text; v_correct boolean;
 v_actual integer:=0; v_degree_awarded boolean:=false; v_topic_title text; v_feedback jsonb;
begin
 if v_user_id is null then raise exception 'Devi accedere per rispondere.'; end if;
 if p_selected_index not between 0 and 3 then raise exception 'Risposta non valida.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id for update;
 if not found or v_game.status<>'active' or v_game.current_turn_user_id<>v_user_id then raise exception 'Non puoi rispondere in questa partita.'; end if;
 select * into v_player from public.jumanji_players where game_id=p_game_id and user_id=v_user_id for update;
 select * into v_turn from public.jumanji_turns where game_id=p_game_id and user_id=v_user_id and status='pending'
  order by turn_no desc limit 1 for update;
 if not found then raise exception 'Non hai prove in sospeso.'; end if;
 if v_turn.question_id is not null then
  select q.answer_index,q.explanation,t.title into v_answer_index,v_explanation,v_topic_title
   from public.challenge_questions q join public.challenge_topics t on t.id=q.topic_id
   where q.id=v_turn.question_id and q.topic_id=v_turn.topic_id;
 else
  select r.answer_index,r.explanation into v_answer_index,v_explanation from public.jumanji_riddles r
   where r.id=v_turn.riddle_id and r.active=true;
 end if;
 if v_answer_index is null then raise exception 'La domanda non è più disponibile.'; end if;
 v_correct:=p_selected_index=v_answer_index;
 if v_turn.question_id is not null then
  if v_correct and not (v_turn.topic_id=any(v_player.degree_topic_ids)) then
   update public.jumanji_players set degree_topic_ids=array_append(degree_topic_ids,v_turn.topic_id)
    where game_id=p_game_id and user_id=v_user_id; v_degree_awarded:=true;
  elsif not v_correct then v_actual:=private.jumanji_change_aura(v_user_id,-3,'JumanJi: risposta errata all''esame');
  end if;
  v_feedback:=pg_catalog.jsonb_build_object('type','degree','is_correct',v_correct,'degree_awarded',v_degree_awarded,
   'topic_title',v_topic_title,'aura_delta',v_actual,'correct_index',v_answer_index,'explanation',v_explanation,
   'message',case when v_degree_awarded then 'Laurea conquistata!' when v_correct then 'Risposta corretta, ma avevi già questa laurea.' else 'Risposta errata: perdi fino a 3 Aura.' end);
  insert into public.jumanji_effects(game_id,turn_id,user_id,effect_key,effect_type,amount,metadata)
   values(p_game_id,v_turn.id,v_user_id,'answer',case when v_correct then 'degree_passed' else 'wrong_answer' end,
    case when v_degree_awarded then 1 else v_actual end,v_feedback) on conflict(turn_id,effect_key) do nothing;
 else
  if v_correct then v_actual:=private.jumanji_change_aura(v_user_id,10,'JumanJi: indovinello risolto');
  else v_actual:=private.jumanji_change_aura(v_user_id,-5,'JumanJi: indovinello fallito'); end if;
  v_feedback:=pg_catalog.jsonb_build_object('type','riddle','is_correct',v_correct,'aura_delta',v_actual,
   'correct_index',v_answer_index,'explanation',v_explanation,
   'message',case when v_correct then 'Enigma risolto: guadagni 10 Aura.' else 'Enigma fallito: perdi fino a 5 Aura.' end);
  insert into public.jumanji_effects(game_id,turn_id,user_id,effect_key,effect_type,amount,metadata)
   values(p_game_id,v_turn.id,v_user_id,'answer',case when v_correct then 'riddle_reward' else 'riddle_penalty' end,v_actual,v_feedback)
   on conflict(turn_id,effect_key) do nothing;
 end if;
 update public.jumanji_turns set status='completed',is_correct=v_correct,result=v_feedback,completed_at=pg_catalog.now() where id=v_turn.id;
 perform private.jumanji_advance_turn(p_game_id,v_user_id);
 return pg_catalog.jsonb_build_object('feedback',v_feedback,'state',public.jumanji_get_state(p_game_id));
end;
$function$;

revoke all on function public.jumanji_get_lobby() from public,anon,authenticated;
revoke all on function public.jumanji_get_state(uuid) from public,anon,authenticated;
revoke all on function public.jumanji_create_game(smallint) from public,anon,authenticated;
revoke all on function public.jumanji_join_game(uuid) from public,anon,authenticated;
revoke all on function public.jumanji_start_game(uuid) from public,anon,authenticated;
revoke all on function public.jumanji_roll_dice(uuid) from public,anon,authenticated;
revoke all on function public.jumanji_answer(uuid,smallint) from public,anon,authenticated;
grant execute on function public.jumanji_get_lobby() to authenticated;
grant execute on function public.jumanji_get_state(uuid) to authenticated;
grant execute on function public.jumanji_create_game(smallint) to authenticated;
grant execute on function public.jumanji_join_game(uuid) to authenticated;
grant execute on function public.jumanji_start_game(uuid) to authenticated;
grant execute on function public.jumanji_roll_dice(uuid) to authenticated;
grant execute on function public.jumanji_answer(uuid,smallint) to authenticated;
revoke all on function private.jumanji_change_aura(uuid,integer,text) from public,anon,authenticated;
revoke all on function private.jumanji_advance_turn(uuid,uuid) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION public.open_collectible_pack()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_usage_date date := (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_free_used integer := 0;
  v_free_remaining integer := 0;
  v_is_free boolean := false;
  v_pack_price integer := 0;
  v_paid_packs_sold bigint := 0;
  v_recent_paid_packs bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_next_pack_price integer := 10;
  v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;
  v_low_balance_paid_used integer := 0;
  v_bingo_round_id uuid;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;
  v_iteration integer;
  v_special_slot integer := NULL;
  v_jumanji_multiplier numeric := 1;
  v_jumanji_modifier_expires_at timestamptz;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from private.collectible_pack_action_blocks b
    where b.user_id = v_user_id
      and b.action_key = 'collectible_pack_open'
      and b.blocked_until > pg_catalog.now()
  ) then
    raise exception 'Al momento non puoi aprire bustine. Riprova più tardi.'
      using errcode = 'P0001';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  -- The upsert is atomic: concurrent requests cannot exceed five free packs
  -- for the same player and Rome-local calendar day.
  insert into private.collectible_pack_daily_usage (
    user_id, usage_date, free_packs_used, updated_at
  )
  values (v_user_id, v_usage_date, 1, pg_catalog.now())
  on conflict (user_id, usage_date) do update
    set free_packs_used = private.collectible_pack_daily_usage.free_packs_used + 1,
        updated_at = pg_catalog.now()
    where private.collectible_pack_daily_usage.free_packs_used < v_free_limit
  returning free_packs_used into v_free_used;

  if found then
    v_is_free := true;
  else
    select coalesce(u.free_packs_used, 0)
      into v_free_used
    from private.collectible_pack_daily_usage u
    where u.user_id = v_user_id
      and u.usage_date = v_usage_date;
    v_free_used := coalesce(v_free_used, 0);
  end if;

  if not v_is_free then
    -- Keep the lock order compatible with Bingo entry/cancellation: active
    -- round first, then the player's wallet. The admin round creator shares
    -- this advisory lock so a purchase cannot land between carryover reads.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('nostratopus:bingo:active-round', 0)
    );

    select r.id
      into v_bingo_round_id
    from public.bingo_rounds r
    where r.status = 'open'
    order by r.created_at desc
    limit 1
    for update;

    select
      e.paid_packs_sold,
      e.base_price,
      e.inflation_step_packs,
      e.inflation_rate
    into
      v_paid_packs_sold,
      v_base_price,
      v_inflation_step_packs,
      v_inflation_rate
    from private.collectible_pack_economy e
    where e.id = 1
    for update;

    if not found then
      raise exception 'Configurazione economica delle bustine non disponibile.';
    end if;

    select pg_catalog.count(*) into v_recent_paid_packs
    from public.bet_transactions t
    where t.transaction_type = 'collectible_pack_purchase'
      and t.amount < 0
      and t.created_at >= pg_catalog.now() - interval '7 days';

    v_inflation_steps := pg_catalog.floor(
      v_recent_paid_packs::numeric / v_inflation_step_packs
    )::bigint;
    v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
    v_pack_price := greatest(
      10,
      least(
        50::numeric,
        pg_catalog.ceil(v_base_price::numeric * v_multiplier)
      )::integer
    );

    select w.balance
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio Aura non trovato.';
    end if;

    v_low_balance_bonus := v_wallet_balance < 60;
    v_free_limit := case when v_low_balance_bonus then 10 else 5 end;
    if v_low_balance_bonus then
      select coalesce(u.low_balance_paid_packs_used, 0)
        into v_low_balance_paid_used
      from private.collectible_pack_daily_usage u
      where u.user_id = v_user_id
        and u.usage_date = v_usage_date;
      v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

      if v_low_balance_paid_used < 12 then
        update private.collectible_pack_daily_usage
        set low_balance_paid_packs_used = low_balance_paid_packs_used + 1,
            updated_at = pg_catalog.now()
        where user_id = v_user_id
          and usage_date = v_usage_date
          and low_balance_paid_packs_used < 12
        returning low_balance_paid_packs_used into v_low_balance_paid_used;

        if not found then
          raise exception 'Non è stato possibile aggiornare il contatore delle bustine scontate.'
            using errcode = 'P0001';
        end if;

        v_pack_price := 1;
      else
        v_pack_price := greatest(
          5,
          least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
        );
      end if;
    end if;

    if not v_low_balance_bonus and v_wallet_balance <= 90 then
      v_pack_price := v_base_price;
    end if;

    select least(3::numeric, coalesce(pg_catalog.exp(pg_catalog.sum(pg_catalog.ln(m.multiplier))), 1::numeric)),
           max(m.expires_at)
      into v_jumanji_multiplier, v_jumanji_modifier_expires_at
    from private.jumanji_pack_price_modifiers m
    where m.user_id = v_user_id and m.expires_at > pg_catalog.now();

    v_pack_price := least(150::numeric,
      pg_catalog.ceil(v_pack_price::numeric * v_jumanji_multiplier))::integer;

    if v_wallet_balance < v_pack_price then
      raise exception 'Aura insufficiente: la bustina costa % Aura e il tuo saldo è %.',
        v_pack_price, v_wallet_balance;
    end if;

    update public.bet_wallets
    set balance = balance - v_pack_price,
        updated_at = pg_catalog.now()
    where user_id = v_user_id
    returning balance into v_wallet_balance;

    insert into public.bet_transactions(
      user_id, amount, transaction_type, note
    )
    values (
      v_user_id,
      -v_pack_price,
      'collectible_pack_purchase',
      'Acquisto bustina Before The K.O. · ' || v_pack_price || ' Aura'
    );

    update private.collectible_pack_economy
    set paid_packs_sold = paid_packs_sold + 1,
        updated_at = pg_catalog.now()
    where id = 1
    returning paid_packs_sold into v_paid_packs_sold;

    -- All paid Aura go to Bingo. If a round is open, its pool grows now;
    -- the carryover mirror keeps the same funds safe if the round is cancelled.
    if v_bingo_round_id is not null then
      update public.bingo_rounds
      set carryover_in = carryover_in + v_pack_price
      where id = v_bingo_round_id;
    end if;

    update public.bingo_settings
    set carryover_balance = carryover_balance + v_pack_price,
        updated_at = pg_catalog.now()
    where singleton = true;

    if not found then
      raise exception 'Il montepremi del Bingo non è configurato.';
    end if;

    v_free_used := greatest(v_free_used, 5);
  else
    select
      e.paid_packs_sold,
      e.base_price,
      e.inflation_step_packs,
      e.inflation_rate
    into
      v_paid_packs_sold,
      v_base_price,
      v_inflation_step_packs,
      v_inflation_rate
    from private.collectible_pack_economy e
    where e.id = 1;

    if not found then
      raise exception 'Configurazione economica delle bustine non disponibile.';
    end if;
  end if;

  -- One 1.5% Special roll per five-card pack, never once per card.
  -- If it succeeds, choose exactly one of the five card positions.
  IF NOT v_is_admin AND pg_catalog.random() < 0.015 THEN
    v_special_slot := 1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
  END IF;

  -- The five-card draw is part of the same transaction. If a draw fails,
  -- the free counter, Aura debit, sales counter and Bingo credit all roll back.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(
      true, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)
    );
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = 'indegna' then
      v_indegna_drawn := true;
    end if;
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  insert into public.user_collectible_cards (
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  select
    v_user_id,
    d.card_id,
    count(*)::integer,
    pg_catalog.now(),
    pg_catalog.now()
  from unnest(v_drawn_ids) as d(card_id)
  group by d.card_id
  on conflict (user_id, card_id)
  do update set
    quantity = public.user_collectible_cards.quantity + excluded.quantity,
    last_obtained_at = pg_catalog.now();

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path
      )
      order by d.ordinality
    ),
    '[]'::jsonb
  )
  into v_pack
  from unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
  join public.collectible_cards c on c.id = d.card_id;

  if v_is_free then
    v_pack_price := 0;
  end if;
  v_free_remaining := greatest(0, v_free_limit - v_free_used);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = v_usage_date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

  select pg_catalog.count(*) into v_recent_paid_packs
  from public.bet_transactions t
  where t.transaction_type = 'collectible_pack_purchase'
    and t.amount < 0
    and t.created_at >= pg_catalog.now() - interval '7 days';

  v_inflation_steps := pg_catalog.floor(
    v_recent_paid_packs::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_next_pack_price := 1;
  elsif v_low_balance_bonus then
    v_next_pack_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
    v_next_pack_price := v_base_price;
  else
    v_next_pack_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;

  select least(3::numeric, coalesce(pg_catalog.exp(pg_catalog.sum(pg_catalog.ln(m.multiplier))), 1::numeric)),
         max(m.expires_at)
    into v_jumanji_multiplier, v_jumanji_modifier_expires_at
  from private.jumanji_pack_price_modifiers m
  where m.user_id = v_user_id and m.expires_at > pg_catalog.now();

  v_next_pack_price := least(150::numeric,
    pg_catalog.ceil(v_next_pack_price::numeric * v_jumanji_multiplier))::integer;

  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  return pg_catalog.jsonb_build_object(
    'cards', v_pack,
    'is_admin', v_is_admin,
    'is_free', v_is_free,
    'pack_cost', v_pack_price,
    'bingo_contribution', v_pack_price,
    'free_pack_limit', v_free_limit,
    'free_packs_used', v_free_used,
    'free_packs_remaining', v_free_remaining,
    'low_balance_paid_pack_limit', 12,
    'low_balance_paid_packs_used', v_low_balance_paid_used,
    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),
    'low_balance_paid_pack_limit_active', v_low_balance_bonus,
    'wallet_balance', v_wallet_balance,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,
    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),
    'inflation_threshold_aura', 90,
    'paid_packs_sold', v_paid_packs_sold,
    'base_price', v_base_price,
    'current_price', v_next_pack_price,
    'jumanji_price_multiplier', v_jumanji_multiplier,
    'jumanji_price_modifier_expires_at', v_jumanji_modifier_expires_at,
    'recent_paid_packs_7d', v_recent_paid_packs,
    'demand_window_days', 7,
    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,
    'max_price', 50,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_collectible_pack_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_free_used integer := 0;
  v_low_balance_paid_used integer := 0;
  v_paid_packs_sold bigint := 0;
  v_recent_paid_packs bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_current_price integer := 10;
  v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;
  v_bonus_packs_remaining integer := 0;
  v_soffocotto_packs_remaining integer := 0;
  v_cmp_plus_packs_remaining integer := 0;
  v_jumanji_multiplier numeric := 1;
  v_jumanji_modifier_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per consultare le bustine disponibili.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  select coalesce(u.free_packs_used, 0)
    into v_free_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_free_used := coalesce(v_free_used, 0);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  select e.paid_packs_sold, e.base_price, e.inflation_step_packs, e.inflation_rate
  into v_paid_packs_sold, v_base_price, v_inflation_step_packs, v_inflation_rate
  from private.collectible_pack_economy e
  where e.id = 1;

  if not found then
    raise exception 'Configurazione economica delle bustine non disponibile.';
  end if;

  select pg_catalog.count(*) into v_recent_paid_packs
  from public.bet_transactions t
  where t.transaction_type = 'collectible_pack_purchase'
    and t.amount < 0
    and t.created_at >= pg_catalog.now() - interval '7 days';

  v_inflation_steps := pg_catalog.floor(
    v_recent_paid_packs::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);

  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_current_price := 1;
  elsif v_low_balance_bonus then
    v_current_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
    v_current_price := v_base_price;
    v_multiplier := 1;
  else
    v_current_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;

  select least(3::numeric, coalesce(pg_catalog.exp(pg_catalog.sum(pg_catalog.ln(m.multiplier))), 1::numeric)),
         max(m.expires_at)
    into v_jumanji_multiplier, v_jumanji_modifier_expires_at
  from private.jumanji_pack_price_modifiers m
  where m.user_id = v_user_id and m.expires_at > pg_catalog.now();

  v_current_price := least(150::numeric,
    pg_catalog.ceil(v_current_price::numeric * v_jumanji_multiplier))::integer;

  select coalesce(w.balance, 0)
    into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;

  select
    count(*) filter (where b.pack_type = 'soffocotto')::integer,
    count(*) filter (where b.pack_type = 'cmp_plus')::integer
  into v_soffocotto_packs_remaining, v_cmp_plus_packs_remaining
  from private.collectible_bonus_pack_credits b
  where b.user_id = v_user_id
    and b.opened_at is null;

  v_soffocotto_packs_remaining := coalesce(v_soffocotto_packs_remaining, 0);
  v_cmp_plus_packs_remaining := coalesce(v_cmp_plus_packs_remaining, 0);
  v_bonus_packs_remaining := v_soffocotto_packs_remaining + v_cmp_plus_packs_remaining;

  return pg_catalog.jsonb_build_object(
    'is_admin', v_is_admin,
    'wallet_balance', v_wallet_balance,
    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),
    'inflation_threshold_aura', 90,
    'free_pack_limit', v_free_limit,
    'free_packs_used', v_free_used,
    'free_packs_remaining', greatest(0, v_free_limit - v_free_used),
    'bonus_packs_remaining', v_bonus_packs_remaining,
    'soffocotto_packs_remaining', v_soffocotto_packs_remaining,
    'cmp_plus_packs_remaining', v_cmp_plus_packs_remaining,
    'low_balance_paid_pack_limit', 12,
    'low_balance_paid_packs_used', v_low_balance_paid_used,
    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),
    'low_balance_paid_pack_limit_active', v_low_balance_bonus,
    'base_price', v_base_price,
    'current_price', v_current_price,
    'jumanji_price_multiplier', v_jumanji_multiplier,
    'jumanji_price_modifier_expires_at', v_jumanji_modifier_expires_at,
    'recent_paid_packs_7d', v_recent_paid_packs,
    'demand_window_days', 7,
    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,
    'max_price', 50,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,
    'paid_packs_sold', v_paid_packs_sold,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs))
  );
end;
$function$
;