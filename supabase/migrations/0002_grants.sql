-- =============================================================================
-- LoveHouse 0002：補上 authenticated 角色的資料表權限
--
-- 為什麼需要這支：
--   0001_init.sql 建了表與 RLS 政策，但 Supabase 新專案不一定會自動把
--   public schema 的資料表權限授予 authenticated 角色。
--   RLS 政策只決定「看得到哪些列」；若角色連表都沒有 GRANT，
--   連查詢都到不了 RLS，會直接得到 42501 permission denied。
--
-- 何時要跑：
--   在 0001 之後跑。這支是 idempotent 的，重跑無害。
--   若 0001 已經跑過、且登入後出現 permission denied，就只跑這支。
--
-- 安全性：
--   只授權給 authenticated（已登入使用者）。
--   明確撤銷 anon，確保未登入者連表都碰不到。
--   真正的資料隔離仍由 RLS 政策負責（PROJECT.md §6.10）。
-- =============================================================================

grant usage on schema public to authenticated;

grant select, insert, update, delete on all tables in schema public to authenticated;

grant execute on all functions in schema public to authenticated;

-- 未登入者不應有任何資料表存取權（RLS 之外的第二道）
revoke all on all tables in schema public from anon;

-- 讓之後 0003 起新建的表自動套用（PROJECT.md §9 後續遷移）
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
