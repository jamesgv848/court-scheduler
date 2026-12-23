-- Enable Row Level Security on public.matches and public.scores, and make the
-- three summary views respect it.
--
-- Apply by hand in the Supabase SQL editor, DEV project first. Not run by CI.
-- Facts this was written against (dev, 2026-12-23):
--   * matches has policies: INSERT, SELECT, UPDATE for `authenticated`
--   * scores  has policies: INSERT, SELECT        for `authenticated`
--   * the app also DELETEs from both (clear schedule, delete match, undo score),
--     which has no policy, so it would silently delete 0 rows once RLS is on.
--     The two DELETE policies below keep today's behaviour for logged-in users.
--   * no function in public is SECURITY DEFINER, so RPCs run as the caller and
--     are covered by these policies
--   * player_totals, pairing_history_view, opponent_history_view are plain views
--     (run as their owner, bypassing RLS) on PostgreSQL 17
-- Behaviour for logged-in users is unchanged; the anon role (anyone holding the
-- public key, not signed in) can no longer read or write either table.

begin;

-- 1. DELETE policies first, so there is no moment where deletes are blocked.
drop policy if exists delete_matches_authenticated on public.matches;
create policy delete_matches_authenticated
  on public.matches for delete to authenticated using (true);

drop policy if exists delete_scores_authenticated on public.scores;
create policy delete_scores_authenticated
  on public.scores for delete to authenticated using (true);

-- 2. Turn RLS on (existing INSERT / SELECT / UPDATE policies start to apply).
alter table public.matches enable row level security;
alter table public.scores  enable row level security;

-- 3. Views read the tables as the caller instead of as the view owner, so they
--    no longer bypass the policies above.
alter view public.player_totals         set (security_invoker = true);
alter view public.pairing_history_view  set (security_invoker = true);
alter view public.opponent_history_view set (security_invoker = true);

commit;

-- ── Rollback (run by hand if something breaks) ───────────────────────────────
-- begin;
--   alter view public.player_totals         reset (security_invoker);
--   alter view public.pairing_history_view  reset (security_invoker);
--   alter view public.opponent_history_view reset (security_invoker);
--   alter table public.matches disable row level security;
--   alter table public.scores  disable row level security;
--   drop policy if exists delete_matches_authenticated on public.matches;
--   drop policy if exists delete_scores_authenticated  on public.scores;
-- commit;
