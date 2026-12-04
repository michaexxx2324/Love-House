-- =============================================================================
-- LoveHouse 0010：生活模組 M4.3 —— 經期（PeriodLog）＋ 親密（IntimacyLog）
--
-- 對應 PROJECT.md
--   §4.3   生活（M4.3）：經期記錄（日期、簡單週期提示；不是醫療建議、不能當
--          避孕依據）、親密記錄（日期、心情／備註）；兩人可見
--   §4.2.8 可見性：生活維持**兩人共享**（Q26），couple_id 是唯一 RLS 邊界；
--          **不加第二道 PIN**（2026-12-04 決定，沿用 §6.8 app 鎖）
--   §6.2   同步策略 B：updated_at（伺服器時間）＋ version 樂觀鎖
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §7.1   共同規範：id / created_at / updated_at / version / deleted_at
--   §7.2   實體：PeriodLog、IntimacyLog（visibilityScope = couple）
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--
-- 這支做兩件事：
--   1. period_logs：每次經期只記「開始日」＋備註。週期長度、下次預測、易孕期
--      全部在 src/features/life/periodMath.ts 的純函式算，資料庫不存衍生值
--      （避免兩部裝置算出不同結果，也避免日後改公式要改資料）。
--   2. intimacy_logs：日期＋心情＋備註。心情是短文字（介面給固定選項），
--      刻意不用資料庫 enum：日後加選項不必再一支 migration。
--
-- 隱私設計（重要）
--   - 兩張表仍只有 couple 邊界（Q26）：兩人都看得到、都能改。
--   - 不加第二道 PIN（2026-12-04 使用者決定）；裝置層保護沿用 §6.8 的 app 鎖，
--     雲端資料靠登入＋RLS。
--   - 親密／經期資料不進任何報表、不與記帳或日曆連動（§4.3）。
--
-- 依賴：0001（couples、app_my_couple_id、app_bump_version）、0002（表權限）
-- ⚠️ 同 0001/0003/0004/0006/0007/0008/0009：不是 idempotent，重跑會報 already exists。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-period-intimacy.mjs。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. period_logs — 經期開始日（§4.3）
-- 一次經期一列，只記開始日；不記結束日（§4.3 只要求「記錄日期」）。
-- 同一天重複輸入會出現兩列；預測用的純函式會自行去重（periodMath.ts）。
-- -----------------------------------------------------------------------------
create table public.period_logs (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  owner_id uuid not null,
  started_on date not null,
  note text,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint period_logs_note_length_check check (
    note is null or char_length(note) <= 2000
  )
);

comment on table public.period_logs is
  '經期開始日（§7.2 PeriodLog）。生活兩人共享（§4.2.8、Q26）；週期預測在客戶端純函式算。';
comment on column public.period_logs.couple_id is
  '所屬 couple；RLS 以 couple_id = app_my_couple_id() 判斷（§4.2.8、§6.10）。';
comment on column public.period_logs.owner_id is
  '建立者 auth.uid()；只記錄來源，不限制可見性（生活共享）。';
comment on column public.period_logs.started_on is
  '經期開始日 YYYY-MM-DD（§4.3）。由應用層驗證不得為未來日期。';
comment on column public.period_logs.note is
  '備註，可為 null，上限 2000 字。';
comment on column public.period_logs.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';
comment on column public.period_logs.deleted_at is
  '軟刪除（§7.1）；查詢由 repository 過濾。';

-- 取最近幾次開始日做週期平均；新的在前。
create index period_logs_couple_started_idx
  on public.period_logs (couple_id, started_on desc)
  where deleted_at is null;

-- -----------------------------------------------------------------------------
-- B. intimacy_logs — 親密記錄（§4.3）
-- 心情是短文字（介面給固定選項）；預設 null＝不填。
-- -----------------------------------------------------------------------------
create table public.intimacy_logs (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  owner_id uuid not null,
  occurred_on date not null,
  mood text,
  note text,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint intimacy_logs_mood_length_check check (
    mood is null or char_length(mood) between 1 and 20
  ),
  constraint intimacy_logs_note_length_check check (
    note is null or char_length(note) <= 2000
  )
);

comment on table public.intimacy_logs is
  '親密記錄（§7.2 IntimacyLog）。生活兩人共享（§4.2.8、Q26）；不進任何統計（§4.3）。';
comment on column public.intimacy_logs.couple_id is
  '所屬 couple；RLS 以 couple_id = app_my_couple_id() 判斷（§4.2.8、§6.10）。';
comment on column public.intimacy_logs.owner_id is
  '建立者 auth.uid()；只記錄來源，不限制可見性（生活共享）。';
comment on column public.intimacy_logs.occurred_on is
  '日期 YYYY-MM-DD（§4.3）。';
comment on column public.intimacy_logs.mood is
  '心情短文字（介面固定選項，例如「甜蜜」「開心」「一般」「累」）；可為 null。刻意不用 enum。';
comment on column public.intimacy_logs.note is
  '備註，可為 null，上限 2000 字。';
comment on column public.intimacy_logs.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';
comment on column public.intimacy_logs.deleted_at is
  '軟刪除（§7.1）；查詢由 repository 過濾。';

-- 列表新的在前。
create index intimacy_logs_couple_occurred_idx
  on public.intimacy_logs (couple_id, occurred_on desc)
  where deleted_at is null;

-- -----------------------------------------------------------------------------
-- C. RLS（Row Level Security）
-- 兩張表同一套：couple 邊界（Q26 共享）＋ insert 時 owner 必須是本人。
-- 沒有 assignee、沒有私人可見性；第二道 PIN 由 §6.8 的 app 鎖承擔。
-- -----------------------------------------------------------------------------
alter table public.period_logs enable row level security;
alter table public.intimacy_logs enable row level security;

-- C1. period_logs
create policy period_logs_select_couple
  on public.period_logs
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy period_logs_select_couple on public.period_logs is
  '生活兩人共享：同 couple 成員可讀（§4.3、Q26、§6.10）。';

create policy period_logs_insert_couple
  on public.period_logs
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
  );

comment on policy period_logs_insert_couple on public.period_logs is
  '只能寫入自己的 couple，且 owner_id 必須是本人（§6.10）。';

create policy period_logs_update_couple
  on public.period_logs
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy period_logs_update_couple on public.period_logs is
  '同 couple 成員可互改，但不可搬到別的 couple（§4.2.8、§6.10）。';

create policy period_logs_delete_couple
  on public.period_logs
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy period_logs_delete_couple on public.period_logs is
  '同 couple 成員可刪；應用層走軟刪除（§7.1）。';

-- C2. intimacy_logs
create policy intimacy_logs_select_couple
  on public.intimacy_logs
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy intimacy_logs_select_couple on public.intimacy_logs is
  '生活兩人共享：同 couple 成員可讀（§4.3、Q26、§6.10）。';

create policy intimacy_logs_insert_couple
  on public.intimacy_logs
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
  );

comment on policy intimacy_logs_insert_couple on public.intimacy_logs is
  '只能寫入自己的 couple，且 owner_id 必須是本人（§6.10）。';

create policy intimacy_logs_update_couple
  on public.intimacy_logs
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy intimacy_logs_update_couple on public.intimacy_logs is
  '同 couple 成員可互改，但不可搬到別的 couple（§4.2.8、§6.10）。';

create policy intimacy_logs_delete_couple
  on public.intimacy_logs
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy intimacy_logs_delete_couple on public.intimacy_logs is
  '同 couple 成員可刪；應用層走軟刪除（§7.1）。';

-- -----------------------------------------------------------------------------
-- D. 觸發器：update 時 version + 1、updated_at = now()（§6.2 樂觀鎖）
-- -----------------------------------------------------------------------------
create trigger period_logs_bump_version
  before update on public.period_logs
  for each row execute function public.app_bump_version();

create trigger intimacy_logs_bump_version
  before update on public.intimacy_logs
  for each row execute function public.app_bump_version();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. 不記經期結束日與流量；§4.3 只要求「記錄日期」。
--   G2. 週期預測是固定公式（最近 3 次平均、21–45 天、預設 28），不是醫療模型；
--       多囊、不規則週期等情況會不準，介面必須寫明。
--   G3. 同一天可以輸入多筆（沒有唯一約束）；預測前會去重，但列表會看到重複。
--   G4. 沒有提醒、沒有行事曆標示；倒數／經期提示不在 M4.3。
--   G5. 親密心情只存短文字，沒有統計或圖表（刻意：不進任何報表）。
-- =============================================================================
