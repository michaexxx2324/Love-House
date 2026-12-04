-- =============================================================================
-- LoveHouse 0011：顯示名稱（MemberProfile）
--
-- 對應 PROJECT.md
--   §4.1   日曆顯示篩選：晶片要顯示「我／對方」的自訂名稱（2026-12-04 要求）
--   §4.3   待辦指派、共同支出、旅行結算也要用同一組名稱
--   §4.2.8 兩人共享（Q26）：兩個成員都能讀到彼此的名稱
--   §6.2   同步策略 B：updated_at（伺服器時間）＋ version 樂觀鎖
--   §6.10  RLS：只有自己能改自己的名稱
--   §7.1   共同規範：updated_at / version
--   §7.2   實體：MemberProfile（新）
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--
-- 為什麼不把 display_name 加在 couple_members：
--   couple_members 刻意沒有寫入政策（只能經 app_create_couple / app_join_couple），
--   加欄位就要開放 UPDATE，而 RLS 無法只允許改某一欄；等於讓使用者可以改 role。
--   另開一張只屬於「顯示資料」的表，寫入面最小，也方便日後加頭像等欄位。
--
-- 為什麼 user_id 是 primary key 而不是 id：
--   一人一個名稱（本專案上限兩人、一人只屬於一對），用 user_id 當鍵最直接，
--   upsert 也只需要 onConflict: user_id。
--
-- 依賴：0001（couples、app_my_couple_id、app_bump_version）、0002（表權限）
-- ⚠️ 同 0001/0003/0004/0006/0007/0008/0009/0010：不是 idempotent。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-profiles.mjs。
-- =============================================================================

create table public.member_profiles (
  user_id uuid primary key,
  couple_id uuid not null references public.couples (id) on delete cascade,
  display_name text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 名稱不可空白、上限 20 字（與 src/lib/people.ts 的驗證一致）。
  constraint member_profiles_display_name_check check (
    char_length(btrim(display_name)) between 1 and 20
  )
);

comment on table public.member_profiles is
  '顯示名稱（自動以 user_id 為鍵）。兩人共享讀取、各自只能改自己的；用於日曆／待辦／記帳的「我／對方」標籤。';
comment on column public.member_profiles.user_id is
  'auth.users.id；一人一筆（本專案上限兩人）。刻意不加 FK，與 couple_members 相同。';
comment on column public.member_profiles.couple_id is
  '所屬 couple；RLS 以 couple_id = app_my_couple_id() 判斷讀取（§6.10）。';
comment on column public.member_profiles.display_name is
  '自訂顯示名稱，1..20 字（trim 後）。未設定時畫面退回「我／對方」。';
comment on column public.member_profiles.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';

create index member_profiles_couple_idx
  on public.member_profiles (couple_id);

alter table public.member_profiles enable row level security;

-- 兩人都讀得到彼此的名稱（Q26 共享）。
create policy member_profiles_select_couple
  on public.member_profiles
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy member_profiles_select_couple on public.member_profiles is
  '同 couple 成員可讀彼此的名稱（Q26）。';

-- 只能建立自己那一筆，且 couple 必須是自己目前的 couple。
create policy member_profiles_insert_own
  on public.member_profiles
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and couple_id = public.app_my_couple_id()
  );

comment on policy member_profiles_insert_own on public.member_profiles is
  '只能建立自己的名稱（user_id = auth.uid()）。';

-- 只能改自己的名稱；couple_id 不可搬走。
create policy member_profiles_update_own
  on public.member_profiles
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and couple_id = public.app_my_couple_id()
  );

comment on policy member_profiles_update_own on public.member_profiles is
  '只能改自己的名稱；不可改別人的、不可搬到別的 couple。';

-- 刻意沒有 delete 政策：名稱不是可以刪掉的資料；要清空請改成別的名字。

create trigger member_profiles_bump_version
  before update on public.member_profiles
  for each row execute function public.app_bump_version();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. 沒有頭像、狀態或其他個人資料欄位。
--   G2. 沒有「未設定」狀態的欄位：未建立列＝未設定，畫面退回「我／對方」。
--   G3. 解除配對（B2）未實作；couple 刪除時 profile 會 cascade 刪除。
-- =============================================================================
