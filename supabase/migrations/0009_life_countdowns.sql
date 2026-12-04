-- =============================================================================
-- LoveHouse 0009：生活模組 M4.2 —— 倒數／紀念日（Countdown）
--
-- 對應 PROJECT.md
--   §4.3   生活（M4.2 倒數）：倒數天數、已過天數；可設每年重複
--          邊界：跨年、閏年、同日重複
--   §4.2.8 可見性：生活維持**兩人共享**（Q26），couple_id 是唯一 RLS 邊界
--   §6.2   同步策略 B：updated_at（伺服器時間）＋ version 樂觀鎖
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §7.1   共同規範：id / created_at / updated_at / version / deleted_at
--   §7.2   實體：Countdown（visibilityScope = couple）
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--   §9     M4 生活：倒數（本支只做倒數；經期／親密在後續 migration）
--
-- 設計說明
--   - 兩人共享（Q26）：couple_id 是 RLS 邊界；owner_id 只記錄誰建立。
--     倒數沒有「指派」概念（指派是待辦的事，0008），所以沒有 assignee 欄位。
--   - target_on 是「目標日」：可以是未來（旅行倒數）或過去（已交往天數）。
--     非每年重複時，日期照原樣顯示與計算。
--   - repeats_yearly = true 時，以 target_on 的**月／日**計算下一次（含今天）；
--     原年份只保留在資料裡，不影響顯示（例如 2020-05-20 交往紀念日 → 每年 5月20日）。
--     2 月 29 日在平年以 2 月 28 日計算，生日／紀念日不會消失一年。
--     展開由 src/features/life/countdownMath.ts 的純函式負責；資料庫不解析日期規則。
--   - 刪除走軟刪除（§7.1）：兩人共用的紀念日，誤刪要能追回；
--     查詢由 repository 以 `deleted_at is null` 過濾（與 0008 todos 一致）。
--
-- 依賴：0001（couples、app_my_couple_id、app_bump_version）、0002（表權限）
-- ⚠️ 同 0001/0003/0004/0006/0007/0008：不是 idempotent，重跑會報 already exists。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-countdowns.mjs。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. countdowns — 倒數／紀念日（§7.2 Countdown，visibilityScope = couple）
-- -----------------------------------------------------------------------------
create table public.countdowns (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  owner_id uuid not null,
  title text not null,
  notes text,
  -- 目標日（可為過去＝已過天數，或未來＝倒數）；必填。
  target_on date not null,
  -- 每年重複：生日、交往紀念日等（§4.3）。
  repeats_yearly boolean not null default false,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- §4.3：標題不可空白，長度 1..200（與 0008 todos 一致）。
  constraint countdowns_title_length_check check (
    char_length(title) between 1 and 200
  ),
  -- 備註可長文本，但要有上限避免誤貼整份文件（與 0008 todos 一致）。
  constraint countdowns_notes_length_check check (
    notes is null or char_length(notes) <= 2000
  )
);

comment on table public.countdowns is
  '倒數／紀念日（§7.2 Countdown）。生活兩人共享（§4.2.8、Q26），couple_id 即 RLS 邊界（§6.10）。';
comment on column public.countdowns.couple_id is
  '倒數所屬的 couple；RLS 以 couple_id = app_my_couple_id() 判斷（§4.2.8、§6.10）。';
comment on column public.countdowns.owner_id is
  '建立者 auth.uid()。只記錄來源，不限制可見性；insert 政策要求等於 auth.uid()。';
comment on column public.countdowns.title is
  '倒數名稱，1..200 字（§4.3）；例如「交往紀念日」「她的生日」「日本旅行」。';
comment on column public.countdowns.notes is
  '備註，可為 null，上限 2000 字。';
comment on column public.countdowns.target_on is
  '目標日 YYYY-MM-DD；可為過去（已過天數）或未來（倒數）（§4.3）。';
comment on column public.countdowns.repeats_yearly is
  '是否每年重複（§4.3）。true 時以月／日計算下一次；2月29日在平年以2月28日計算。';
comment on column public.countdowns.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';
comment on column public.countdowns.deleted_at is
  '軟刪除（§7.1）。兩人共用，誤刪可追回；查詢由 repository 過濾。';

-- 列表按 couple 撈出未刪除的倒數；排序（下一次發生、已過天數）在客戶端純函式做。
create index countdowns_couple_target_idx
  on public.countdowns (couple_id, target_on)
  where deleted_at is null;

-- -----------------------------------------------------------------------------
-- B. RLS（Row Level Security）
-- 原則：每張表都 enable RLS；可見性一律由資料庫判斷（§6.10）。
-- 生活兩人共享（§4.2.8、Q26），因此政策條件只有 couple 邊界；
-- 唯一的 owner 檢查是 insert 時 owner_id 必須是本人（防冒用他人身分建立）。
-- -----------------------------------------------------------------------------
alter table public.countdowns enable row level security;

create policy countdowns_select_couple
  on public.countdowns
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy countdowns_select_couple on public.countdowns is
  '生活兩人共享：同 couple 成員可讀全部倒數，含對方建立的（§4.3、Q26、§6.10）。';

create policy countdowns_insert_couple
  on public.countdowns
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
  );

comment on policy countdowns_insert_couple on public.countdowns is
  '只能寫入自己的 couple，且 owner_id 必須是本人（§4.2.8、§6.10）。';

create policy countdowns_update_couple
  on public.countdowns
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy countdowns_update_couple on public.countdowns is
  '同 couple 成員可互改，但不可搬到別的 couple（§4.2.8、§6.10）。';

create policy countdowns_delete_couple
  on public.countdowns
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy countdowns_delete_couple on public.countdowns is
  '同 couple 成員可刪；應用層走軟刪除 deleted_at（§7.1）。';

-- -----------------------------------------------------------------------------
-- C. 觸發器：update 時 version + 1、updated_at = now()（§6.2 樂觀鎖）
-- -----------------------------------------------------------------------------
create trigger countdowns_bump_version
  before update on public.countdowns
  for each row execute function public.app_bump_version();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. 沒有「提醒」欄位與本地通知（§6.4 的倒數提醒不在 M4.2）。
--   G2. 每年重複的 2月29日 → 平年 2月28日 是產品決定，不是資料庫約束；
--       資料庫只存原始 target_on。
--   G3. 沒有「重複幾次」或「結束日」；每年重複永久有效，要停就刪除或改成不重複。
--   G4. RLS 不過濾 deleted_at；軟刪除的列仍可被同 couple 讀到，
--       由 repository 過濾（與 0003、0008 相同取捨）。
-- =============================================================================
