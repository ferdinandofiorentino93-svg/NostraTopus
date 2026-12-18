-- Remove consumed Strumentopoli inventory entries for every user.
-- Purchased and active tools are intentionally preserved; related effect logs remain intact.
delete from public.user_abilities
where status = 'used';
