-- =============================================================================
-- LoveHouse 0008：生活模組 M4.1 —— 待辦清單（TodoItem）
--
-- 對應 PROJECT.md
--   §4.3   生活（M4.1 待辦）：新增、勾選完成、刪除、指派「我／對方／不指定」、
--          到期日、按「逾期／今日／本週／之後／未定日期」分組；「可自定義外觀」延後
--   §4.2.8 可見性：生活維持**兩人共享**（Q26），couple_id 是唯一 RLS 邊界
--   §6.2   同步策略 B：updated_at（伺服器時間）＋ version 樂觀鎖
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §7.1   共同規範：id / created_at / updated_at / version / deleted_at
--   §7.2   實體：TodoItem（visibilityScope = couple）
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--   §9     M4 生活：待辦（本支只做待辦；倒數／經期／親密在後續 migration）
--
-- 這支做兩件事：
--   1. 新函式 app_is_my_couple_member()：檢查某個 user 是否屬於「我配對中的 couple」
--      —— 指派對象的 RLS 邊界（不能用 app_is_couple_member(couple_id)，那檢查的是
--      「呼叫者是不是成員」，不是「被指派者是不是成員」）。
--   2. 新表 todos ＋ RLS ＋ 索引。
--
-- 依賴：0001（couples、couple_members、app_my_couple_id、app_bump_version）、
--       0002（authenticated 表權限與 default privileges）
-- ⚠️ 同 0001/0003/0004/0006/0007：不是 idempotent，重跑會報 already exists。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-life.mjs。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. app_is_my_couple_member(p_user) — 被指派者是否屬於我這一對
--
-- 為什麼不用 app_is_couple_member(p_couple)：
--   那個函式判斷的是「auth.uid() 是不是 p_couple 的成員」，回答不了
--   「assignee_user_id 是不是同一對的成員」。指派是「把我的待辦交給他」，
--   必須擋掉任意 uuid（例如對方帳號以外的人），否則 RLS 只擋了 couple 邊界，
--   被指派者可以是任何存在的使用者。
--
-- security definer 的理由與 0001 的 app_* 系列相同：RLS 判斷必須不受呼叫者
-- 自身政策影響（couple_members 沒有寫入政策，讀取只看得到自己的 couple）。
-- -----------------------------------------------------------------------------
create or replace function public.app_is_my_couple_member(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.couple_members as cm
    where cm.couple_id = public.app_my_couple_id()
      and cm.user_id = p_user
  )
$$;

comment on function public.app_is_my_couple_member(uuid) is
  'p_user 是否與 auth.uid() 屬於同一個 couple；用於待辦指派對象的 RLS 邊界（§4.3、§6.10）。';

-- -----------------------------------------------------------------------------
-- B. todos — 待辦（§7.2 TodoItem，visibilityScope = couple）
--
-- 設計說明
--   - 兩人共享（Q26）：couple_id 是 RLS 邊界；owner_id 只記錄誰建立，
--     不用來限制可見性。指派（assignee_user_id）是「誰負責」，**不是可見性開關**。
--   - 完成與否用 done_at（timestamptz）表示：null＝未完成。
--     不用 boolean，是因為「幾時完成」在列表排序與日後統計都用得到，
--     而且取消完成只要寫回 null，不需要兩個欄位。
--   - 到期日 due_on 可為 null（未定日期）；日期與時間分開是沿用日曆的作法
--     （0003：同一時區、不處理 DST）。
--   - 刪除走軟刪除（§7.1 deleted_at）：兩個人的共用清單，誤刪要能追回；
--     RLS 不過濾 deleted_at，查詢由 repository 以 `deleted_at is null` 過濾
--     （與 calendar_events 一致）。
-- -----------------------------------------------------------------------------
create table public.todos (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  owner_id uuid not null,
  title text not null,
  notes text,
  -- null＝不指定；否則必須是同 couple 成員（RLS 的 insert / update 政策檢查）。
  assignee_user_id uuid,
  due_on date,
  -- null＝未完成；有值＝完成的時間（§4.3 可勾選）。
  done_at timestamptz,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- §4.3：標題不可空白，長度 1..200（比照 0003 的 calendar_events）。
  constraint todos_title_length_check check (
    char_length(title) between 1 and 200
  ),
  -- 備註可長文本（§4.1 備註的原則），但要有上限避免誤貼整份文件。
  constraint todos_notes_length_check check (
    notes is null or char_length(notes) <= 2000
  )
);

comment on table public.todos is
  '待辦清單（§7.2 TodoItem）。生活兩人共享（§4.2.8、Q26），couple_id 即 RLS 邊界（§6.10）。';
comment on column public.todos.couple_id is
  '待辦所屬的 couple；RLS 以 couple_id = app_my_couple_id() 判斷（§4.2.8、§6.10）。';
comment on column public.todos.owner_id is
  '建立者 auth.uid()。只記錄來源，不限制可見性；insert 政策要求等於 auth.uid()。';
comment on column public.todos.title is
  '待辦標題，1..200 字（§4.3）。';
comment on column public.todos.notes is
  '備註，可為 null，上限 2000 字。';
comment on column public.todos.assignee_user_id is
  '指派給誰：null＝不指定；否則必須是本 couple 成員（RLS insert / update 檢查）。只是負責人，不是可見性開關（§4.3）。';
comment on column public.todos.due_on is
  '到期日 YYYY-MM-DD；null＝未定日期。分組（逾期／今日／本週／之後）在客戶端純函式計算（§4.3）。';
comment on column public.todos.done_at is
  '完成時間；null＝未完成（§4.3 可勾選）。取消完成寫回 null。';
comment on column public.todos.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';
comment on column public.todos.deleted_at is
  '軟刪除（§7.1）。兩人共用清單，誤刪可追回；查詢由 repository 過濾。';

-- 列表主要按 couple 撈出未刪除的待辦，再依 due_on 排序；
-- 部分索引只涵蓋未刪除的列，避免歷史待辦讓索引越來越大。
create index todos_couple_due_idx
  on public.todos (couple_id, due_on)
  where deleted_at is null;

-- 已完成區塊與「今日完成」的查詢。
create index todos_couple_done_idx
  on public.todos (couple_id, done_at)
  where deleted_at is null;

-- -----------------------------------------------------------------------------
-- C. RLS（Row Level Security）
-- 原則：每張表都 enable RLS；可見性一律由資料庫判斷（§6.10）。
-- 生活兩人共享（§4.2.8、Q26），因此政策條件只有 couple 邊界；
-- 唯一的 owner 檢查是 insert 時 owner_id 必須是本人（防冒用他人身分建立）。
-- 指派對象另外檢查：必須是本 couple 成員，不能是任意 uuid。
-- -----------------------------------------------------------------------------
alter table public.todos enable row level security;

create policy todos_select_couple
  on public.todos
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy todos_select_couple on public.todos is
  '生活兩人共享：同 couple 成員可讀全部待辦，含對方建立與指派的（§4.3、Q26、§6.10）。';

create policy todos_insert_couple
  on public.todos
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
    and (
      assignee_user_id is null
      or public.app_is_my_couple_member(assignee_user_id)
    )
  );

comment on policy todos_insert_couple on public.todos is
  '只能寫入自己的 couple；owner_id 必須是本人；指派對象必須是本 couple 成員（§4.3、§6.10）。';

-- update 沒有 owner 限制：共用清單，兩人都可以勾選完成（等同共享交易可互改的原則）。
create policy todos_update_couple
  on public.todos
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (
    couple_id = public.app_my_couple_id()
    and (
      assignee_user_id is null
      or public.app_is_my_couple_member(assignee_user_id)
    )
  );

comment on policy todos_update_couple on public.todos is
  '同 couple 成員可改（含勾選完成）；不可搬到別的 couple，也不可指派給非成員（§4.3、§6.10）。';

create policy todos_delete_couple
  on public.todos
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy todos_delete_couple on public.todos is
  '同 couple 成員可刪；應用層走軟刪除 deleted_at（§7.1）。';

-- -----------------------------------------------------------------------------
-- D. 觸發器：update 時 version + 1、updated_at = now()（§6.2 樂觀鎖）
-- -----------------------------------------------------------------------------
create trigger todos_bump_version
  before update on public.todos
  for each row execute function public.app_bump_version();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. 沒有「已完成自動封存／清除」機制；清單會一直累積，靠 UI 收合已完成區塊。
--   G2. 待辦與日曆沒有連結（待辦到期日不會出現在月視圖）；M4.1 只做清單本身。
--   G3. 本地通知（§6.4）不在 M4.1，未建立任何通知相關欄位。
--   G4. RLS 不過濾 deleted_at；軟刪除的列仍可被同 couple 讀到，
--       由 repository 過濾（與 0003 calendar_events 相同取捨）。
-- =============================================================================
