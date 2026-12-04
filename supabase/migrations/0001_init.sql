-- =============================================================================
-- LoveHouse — 0001_init.sql
-- M0 資料庫遷移：身分／配對／記帳基礎 schema 與 RLS
--
-- 這份檔案的狀態
--   ※ 「未在真實 Supabase 上執行過」；Supabase 專案建立後，必須先跑一次並驗證
--     （SQL Editor 貼上執行，或 supabase db push），確認通過再寫入真實資料。
--   ※ 本次僅做離線語法驗證（PGlite）；未連線任何資料庫。
--
-- 範圍
--   M0 只建「身分與配對 + 記帳」。
--   日曆（CalendarEvent / EventException）與生活（TodoItem / Countdown /
--   PeriodLog / IntimacyLog）相關表「不在本檔」，排在 0002 遷移
--   （PROJECT.md §7.2「日曆」「生活」分組、§4.3、§9 M2–M4）。
--   同樣延後的還有：Attachment、TransferGroup、Goal、FxRateSnapshot、OcrJob、
--   ImportJob、SyncCursor（§7.2）；本檔只保留欄位佔位（transfer_group_id 等）。
--
-- 環境前提（Supabase / PostgreSQL 15+）
--   - auth schema 與 auth.uid() 由 Supabase 提供，本檔「不定義」auth.uid()。
--   - anon / authenticated 角色由 Supabase 提供。
--   - public schema 已存在（Supabase 預設）。
--
-- 對應 PROJECT.md
--   §4.2.8 可見性：私人 vs 共同（三條硬規則）
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §7.1   共同規範：id / created_at / updated_at / version / deleted_at
--   §7.2   實體：Couple、Membership、Ledger、Trip、Wallet、Category、
--          Transaction、AuditLog
--   §7.3   關鍵約束 1–13
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--
-- 風格
--   - 識別字全部小寫，SQL 關鍵字全部小寫。
--   - 金額一律用最小單位整數 bigint（§7.3-4）。
--   - 時間一律 timestamptz + now()（伺服器時間，§7.1）。
--   - 每張表都 enable row level security；沒有給 insert/update/delete 政策的表，
--     代表「只能經 security definer 函式寫入」（例如 couple_members、couples）。
--   - `before` / `after` 是 SQL 標準的觸發器關鍵字，欄名加雙引號避免歧義；
--     Supabase / PostgREST 回傳的欄名仍為小寫 before / after。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. 擴充
-- gen_random_uuid() 由 pgcrypto 提供（PG13+ 核心也有，但依 §7.1 明確安裝）。
-- -----------------------------------------------------------------------------
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- B. 資料表
-- 所有表共同規範（§7.1）：id uuid、created_at/updated_at timestamptz、version
-- （有樂觀鎖需求的表）、deleted_at（有軟刪除需求的表）。
-- -----------------------------------------------------------------------------

-- B1. couples — 配對關係本體與邀請碼
-- 對應 §7.2「身分與配對」的 Couple。
-- 寫入只允許經 app_create_couple()（security definer）；不開放 insert/delete 政策。
create table public.couples (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint couples_invite_code_format check (invite_code ~ '^[A-Z0-9]{6}$')
);

comment on table public.couples is
  '配對關係（§7.2 Couple）。邀請碼由 app_create_couple() 產生；上限兩人由 app_join_couple() 檢查。';
comment on column public.couples.invite_code is
  '6 碼大寫英數邀請碼（§6.10 配對流程）；唯一，衝突時由 app_create_couple() 重試。';

-- B2. couple_members — 成員關係（§7.2 Membership，上限 2 筆）
-- unique(user_id) 表示一個人同時只能屬於一對；unique(couple_id, user_id) 防重複加入。
-- 寫入只允許經 app_create_couple() / app_join_couple()；不開放寫入政策。
create table public.couple_members (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  user_id uuid not null,
  role text not null default 'member',
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint couple_members_couple_user_key unique (couple_id, user_id),
  constraint couple_members_user_key unique (user_id)
);

comment on table public.couple_members is
  'couple 與 auth.users 的成員關係（§7.2 Membership）。上限 2 人（§4.2.8）；寫入僅經 security definer 函式。';
comment on column public.couple_members.role is
  '角色：建立者為 owner、加入者為 member；預設 member。';
comment on column public.couple_members.user_id is
  'Supabase auth.users.id。刻意不加 FK：auth schema 由 Supabase 管理（§7.2 User）。';

-- B3. ledgers — 帳本（§7.2 Ledger）
-- personal 必須有 owner_user_id；trip 必須為 null（§7.3-10）。
-- version 為樂觀鎖（§7.1）；由 app_bump_version() 遞增。
create table public.ledgers (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  kind text not null,
  owner_user_id uuid,
  name text not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ledgers_kind_check check (kind in ('personal', 'trip')),
  constraint ledgers_owner_matches_kind check (
    (kind = 'personal' and owner_user_id is not null)
    or (kind = 'trip' and owner_user_id is null)
  )
);

comment on table public.ledgers is
  '帳本（§7.2 Ledger）：personal 屬個人、trip 屬旅行。可見性見 §4.2.8、§6.10。';
comment on column public.ledgers.kind is
  'personal / trip（§7.2）。personal 必填 owner_user_id、trip 必為 null（§7.3-10）。';
comment on column public.ledgers.owner_user_id is
  'personal 帳本的主人；trip 帳本為 null（§7.3-10）。RLS 以它判斷私人帳本可見性（§6.10）。';

-- B4. trips — 旅行（§7.2 Trip）
-- 一個 trip 對應一本 trip ledger（ledger_id unique）；刪 ledger 連帶刪 trip。
-- fxMode/fixedFxRate/settlementCurrency 對應 §7.3-5「匯率在記帳當下寫入並保存」。
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  ledger_id uuid not null unique references public.ledgers (id) on delete cascade,
  name text not null,
  destination text,
  starts_on date not null,
  ends_on date,
  budget_minor bigint,
  fx_mode text not null default 'fixed',
  fixed_fx_rate numeric(18, 8),
  settlement_currency text not null,
  status text not null default 'ongoing',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trips_fx_mode_check check (fx_mode in ('fixed', 'live')),
  constraint trips_status_check check (status in ('ongoing', 'finished')),
  constraint trips_date_range_check check (ends_on is null or ends_on >= starts_on)
);

comment on table public.trips is
  '旅行（§7.2 Trip）。ledger_id unique：一本 trip 帳本只對應一個旅行；刪 ledger 會 cascade 刪 trip。';
comment on column public.trips.ledger_id is
  '必須指向 kind = trip 的 ledger；由 trips_check_ledger_kind 觸發器檢查。';
comment on column public.trips.fx_mode is
  'fixed / live（§7.3-5）；fixed 時使用 fixed_fx_rate，live 時由 Edge Function 取得快照。';

-- B5. wallets — 錢包（§7.2 Wallet）
-- 餘額一律由 opening_balance + Σ交易 計算，不允許手動填當前餘額（§7.3-2）。
-- archived 對應軟刪除；不允許硬刪錢包以免交易孤兒化（§7.3-6）。
create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  ledger_id uuid not null references public.ledgers (id) on delete cascade,
  owner_user_id uuid not null,
  name text not null,
  type text not null,
  opening_balance_minor bigint not null default 0,
  currency text not null default 'HKD',
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wallets_type_check check (
    type in ('cash', 'bank', 'credit', 'receivable', 'payable')
  )
);

comment on table public.wallets is
  '錢包（§7.2 Wallet）。負債用負餘額與應收／應付錢包表達，不另建表（§7.4）。';
comment on column public.wallets.opening_balance_minor is
  '期初餘額，最小單位整數（§7.3-2、§7.3-4）；當前餘額只能由交易計算。';
comment on column public.wallets.archived is
  '封存＝軟刪除；既有交易不可孤兒化（§7.3-6），因此不提供硬刪。';

-- B6. categories — 分類（§7.2 Category）
-- 刪分類時既有交易不可孤兒化（§7.3-6），以 deleted_at 軟刪除。
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  ledger_id uuid not null references public.ledgers (id) on delete cascade,
  name text not null,
  icon text,
  color text,
  kind text not null,
  parent_id uuid references public.categories (id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint categories_kind_check check (kind in ('expense', 'income')),
  constraint categories_parent_not_self check (parent_id is null or parent_id <> id)
);

comment on table public.categories is
  '分類（§7.2 Category）。parent_id 支援兩層分類；既有交易不可孤兒化（§7.3-6）。';
comment on column public.categories.deleted_at is
  '軟刪除（§7.1）；報表與列表應排除 deleted_at 非 null 的分類。';
comment on column public.categories.parent_id is
  '上層分類；刪上層時子分類變回頂層（on delete set null），交易不受影響。';

-- B7. transactions — 交易（§7.2 Transaction）
-- visibility_scope 反正規化儲存，RLS 直接判斷它（§6.10）。
-- attribution 與 visibility_scope 的一致性由觸發器檢查（§7.3-12）。
-- transfer_group_id 目前無 FK：TransferGroup 表延後到後續遷移（§7.2）。
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  ledger_id uuid not null references public.ledgers (id) on delete cascade,
  wallet_id uuid not null references public.wallets (id),
  category_id uuid references public.categories (id),
  kind text not null,
  amount_minor bigint not null,
  currency text not null,
  fx_rate numeric(18, 8) not null default 1,
  base_amount_minor bigint not null,
  occurred_on date not null,
  note text,
  payer_user_id uuid not null,
  attribution text not null default 'self',
  split_ratio numeric(5, 4) not null default 0.5,
  visibility_scope text not null default 'personal',
  ocr_status text not null default 'none',
  transfer_group_id uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_kind_check check (kind in ('expense', 'income', 'transfer')),
  constraint transactions_attribution_check check (attribution in ('self', 'shared')),
  constraint transactions_split_ratio_check check (split_ratio between 0 and 1),
  constraint transactions_visibility_scope_check check (
    visibility_scope in ('personal', 'couple')
  ),
  constraint transactions_ocr_status_check check (
    ocr_status in ('none', 'recognized', 'confirmed')
  )
);

comment on table public.transactions is
  '交易（§7.2 Transaction）。一條交易只屬一本帳本（§7.3-7）；shared 交易只有一筆，不複製（§7.3-13）。';
comment on column public.transactions.visibility_scope is
  'personal / couple（§7.1）。反正規化存在交易上，RLS 直接判斷（§6.10）；與 attribution 的一致性由觸發器檢查（§7.3-12）。';
comment on column public.transactions.attribution is
  'self / shared（§7.2）。只是原始資料，報表計算在 lib/report/attribution.ts（§7.3-8）。';
comment on column public.transactions.split_ratio is
  '付款人承擔比例，預設 0.5（§7.3-9）；分攤尾數歸付款人。';
comment on column public.transactions.transfer_group_id is
  '轉帳分組（§7.3-1）。TransferGroup 表延後遷移，故此欄目前無 FK。';
comment on column public.transactions.ocr_status is
  'OCR 狀態（§7.3-11）：confirmed 前不得計入任何報表。';
comment on column public.transactions.deleted_at is
  '軟刪除（§7.1）；硬刪除不開放給客戶端，稽核紀錄另存 audit_logs（§7.3-3）。';

-- B8. audit_logs — 稽核紀錄（§7.2 AuditLog）
-- 只可 insert、只可讀自己 couple；不可 update/delete（append-only，§7.3-3）。
-- `at` 是事件時間；created_at/updated_at 依 §7.1 共同規範保留。
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  entity text not null,
  entity_id uuid not null,
  actor_user_id uuid not null,
  "before" jsonb,
  "after" jsonb,
  "at" timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.audit_logs is
  '稽核紀錄（§7.2 AuditLog、§7.3-3）：修改歷史交易必須寫一筆；append-only。';
comment on column public.audit_logs."before" is
  '修改前快照（jsonb）；before/after 為 SQL 觸發器關鍵字，欄名以雙引號保留小寫。';
comment on column public.audit_logs."after" is
  '修改後快照（jsonb）。';
comment on column public.audit_logs."at" is
  '事件時間（§7.2）；created_at/updated_at 依 §7.1 一併保留。';

-- -----------------------------------------------------------------------------
-- C. 輔助函式（全部 security definer + set search_path = public）
-- 目的：讓 RLS 政策能安全查詢成員關係，同時避免 policy 互相遞迴。
-- 這些函式是 RLS 的唯一判斷來源；前端不得自行實作可見性（§6.10）。
-- -----------------------------------------------------------------------------

-- C1. app_my_couple_id() — 目前登入者所屬的 couple（未配對回 null）
-- 對應 §4.2.7 認證狀態機的 unpaired 判斷、§7.2 Membership。
create or replace function public.app_my_couple_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select cm.couple_id
  from public.couple_members as cm
  where cm.user_id = auth.uid()
  limit 1
$$;

comment on function public.app_my_couple_id() is
  '回傳 auth.uid() 所屬的 couple_id；未登入或未配對回 null（§7.2 Membership、§6.10）。';

-- C2. app_is_couple_member(p_couple) — 是否為該 couple 的成員
create or replace function public.app_is_couple_member(p_couple uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.couple_members as cm
    where cm.couple_id = p_couple
      and cm.user_id = auth.uid()
  )
$$;

comment on function public.app_is_couple_member(uuid) is
  'auth.uid() 是否為 p_couple 的成員；RLS 的 couple 邊界（§6.10）。';

-- C3. app_can_see_ledger(p_ledger) — 是否看得到該帳本
-- 規則：同 couple 且（trip 帳本所有人可見，或 personal 帳本主人是自己）
-- 對應 §4.2.8、§6.10、§7.3-10。
create or replace function public.app_can_see_ledger(p_ledger uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.ledgers as l
    join public.couple_members as cm on cm.couple_id = l.couple_id
    where l.id = p_ledger
      and cm.user_id = auth.uid()
      and (l.kind = 'trip' or l.owner_user_id = auth.uid())
  )
$$;

comment on function public.app_can_see_ledger(uuid) is
  '同 couple 且（trip 帳本或本人 personal 帳本）才回 true（§4.2.8、§6.10）。';

-- C4. app_create_couple() — 建立配對並回傳 6 碼邀請碼
-- 流程：檢查登入與是否已配對 → 產生唯一邀請碼（衝突重試）→ 建 couple →
--       把自己加入 couple_members（role = owner）→ 回傳邀請碼。
-- 任何一步 raise，整個函式（含先前的 insert）都會 rollback，不會留下孤兒 couple。
create or replace function public.app_create_couple()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  v_code text;
  v_couple_id uuid;
  v_attempt integer;
begin
  if v_user_id is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  if exists (
    select 1 from public.couple_members as cm where cm.user_id = v_user_id
  ) then
    raise exception 'ALREADY_PAIRED';
  end if;

  for v_attempt in 1..10 loop
    select string_agg(
             substr(
               v_alphabet,
               1 + floor(random() * length(v_alphabet))::integer,
               1
             ),
             ''
           )
      into v_code
      from generate_series(1, 6);

    begin
      insert into public.couples (invite_code)
      values (v_code)
      returning id into v_couple_id;

      exit;
    exception
      when unique_violation then
        -- 邀請碼撞號：重試下一組（§6.10 配對流程）
        v_couple_id := null;
    end;
  end loop;

  if v_couple_id is null then
    raise exception 'INVITE_CODE_GENERATION_FAILED';
  end if;

  insert into public.couple_members (couple_id, user_id, role)
  values (v_couple_id, v_user_id, 'owner');

  return v_code;
end;
$$;

comment on function public.app_create_couple() is
  '建立一對並回傳 6 碼大寫英數邀請碼（§6.10 配對流程、§7.2 Couple/Membership）；呼叫者需已登入且尚未配對。';

-- C5. app_join_couple(p_code) — 以邀請碼加入配對，回傳 couple_id
-- 錯誤碼（訊息字串）：NOT_AUTHENTICATED / CODE_REQUIRED / ALREADY_PAIRED /
--                      CODE_NOT_FOUND / COUPLE_FULL。
-- FOR UPDATE 鎖 couple 列，避免兩人同時加入造成第三人（§7.2 Membership 上限 2）。
create or replace function public.app_join_couple(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_couple_id uuid;
  v_member_count integer;
begin
  if v_user_id is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  if p_code is null or length(trim(p_code)) = 0 then
    raise exception 'CODE_REQUIRED';
  end if;

  if exists (
    select 1 from public.couple_members as cm where cm.user_id = v_user_id
  ) then
    raise exception 'ALREADY_PAIRED';
  end if;

  select c.id
    into v_couple_id
  from public.couples as c
  where c.invite_code = upper(trim(p_code))
  for update;

  if v_couple_id is null then
    raise exception 'CODE_NOT_FOUND';
  end if;

  select count(*)
    into v_member_count
  from public.couple_members as cm
  where cm.couple_id = v_couple_id;

  if v_member_count >= 2 then
    raise exception 'COUPLE_FULL';
  end if;

  insert into public.couple_members (couple_id, user_id, role)
  values (v_couple_id, v_user_id, 'member');

  return v_couple_id;
end;
$$;

comment on function public.app_join_couple(text) is
  '以邀請碼加入配對，成功回 couple_id；找不到 CODE_NOT_FOUND、已滿 COUPLE_FULL（§6.10、§7.2 Membership）。';

-- C6. 函式授權（§6.10：可見性由資料庫判斷）
-- 只給 authenticated；函式內部用 auth.uid() 自行檢查身分。
-- 觸發器用的函式（app_set_updated_at 等）不需 execute 授權，故不列入。
revoke all on function public.app_my_couple_id() from public;
revoke all on function public.app_is_couple_member(uuid) from public;
revoke all on function public.app_can_see_ledger(uuid) from public;
revoke all on function public.app_create_couple() from public;
revoke all on function public.app_join_couple(text) from public;

grant execute on function public.app_my_couple_id() to authenticated;
grant execute on function public.app_is_couple_member(uuid) to authenticated;
grant execute on function public.app_can_see_ledger(uuid) to authenticated;
grant execute on function public.app_create_couple() to authenticated;
grant execute on function public.app_join_couple(text) to authenticated;

-- -----------------------------------------------------------------------------
-- D. RLS（Row Level Security）
-- 原則：每張表都 enable RLS；可見性一律由資料庫判斷（§6.10）。
-- 沒有提供 insert/update/delete 政策，即代表該操作只能經 security definer 函式。
-- -----------------------------------------------------------------------------

alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.ledgers enable row level security;
alter table public.trips enable row level security;
alter table public.wallets enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.audit_logs enable row level security;

-- D1. couples — 只有自己的 couple 可 select / update（§7.2 身分與配對）
create policy couples_select_own
  on public.couples
  for select
  to authenticated
  using (id = public.app_my_couple_id());

create policy couples_update_own
  on public.couples
  for update
  to authenticated
  using (id = public.app_my_couple_id())
  with check (id = public.app_my_couple_id());

-- D2. couple_members — 只有同 couple 成員可 select（§7.2 Membership）
-- 刻意沒有 insert/update/delete 政策：加入與建立只能走 app_* 函式。
create policy couple_members_select_same_couple
  on public.couple_members
  for select
  to authenticated
  using (public.app_is_couple_member(couple_id));

-- D3. ledgers — couple 成員且（trip 帳本或本人 personal 帳本）
-- 對應 §4.2.8、§6.10、§7.3-10。
create policy ledgers_select_visible
  on public.ledgers
  for select
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and (kind = 'trip' or owner_user_id = auth.uid())
  );

-- 寫入政策（M1 記帳需要；依 §6.10 的可見性規則推導，非原始需求逐條列出）。
create policy ledgers_insert_visible
  on public.ledgers
  for insert
  to authenticated
  with check (
    public.app_is_couple_member(couple_id)
    and (kind = 'trip' or owner_user_id = auth.uid())
  );

create policy ledgers_update_visible
  on public.ledgers
  for update
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and (kind = 'trip' or owner_user_id = auth.uid())
  )
  with check (
    public.app_is_couple_member(couple_id)
    and (kind = 'trip' or owner_user_id = auth.uid())
  );

-- D4. trips — 透過 app_can_see_ledger(ledger_id)（§4.2.8、§6.10）
create policy trips_select_visible
  on public.trips
  for select
  to authenticated
  using (public.app_can_see_ledger(ledger_id));

-- 寫入政策（同上，為 M1 旅行建立／編輯推導）。
create policy trips_insert_visible
  on public.trips
  for insert
  to authenticated
  with check (public.app_can_see_ledger(ledger_id));

create policy trips_update_visible
  on public.trips
  for update
  to authenticated
  using (public.app_can_see_ledger(ledger_id))
  with check (public.app_can_see_ledger(ledger_id));

-- D5. wallets — app_can_see_ledger(ledger_id) 或 owner_user_id = auth.uid()
-- 對應 §4.2.8-3（旅行帳本不顯示對方錢包餘額是 UI 規則；DB 只看得到自己可見帳本）。
create policy wallets_select_visible
  on public.wallets
  for select
  to authenticated
  using (
    public.app_can_see_ledger(ledger_id)
    or owner_user_id = auth.uid()
  );

create policy wallets_insert_visible
  on public.wallets
  for insert
  to authenticated
  with check (
    public.app_can_see_ledger(ledger_id)
    or owner_user_id = auth.uid()
  );

create policy wallets_update_visible
  on public.wallets
  for update
  to authenticated
  using (
    public.app_can_see_ledger(ledger_id)
    or owner_user_id = auth.uid()
  )
  with check (
    public.app_can_see_ledger(ledger_id)
    or owner_user_id = auth.uid()
  );

-- D6. categories — couple 成員且 app_can_see_ledger(ledger_id)
create policy categories_select_visible
  on public.categories
  for select
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and public.app_can_see_ledger(ledger_id)
  );

create policy categories_insert_visible
  on public.categories
  for insert
  to authenticated
  with check (
    public.app_is_couple_member(couple_id)
    and public.app_can_see_ledger(ledger_id)
  );

create policy categories_update_visible
  on public.categories
  for update
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and public.app_can_see_ledger(ledger_id)
  )
  with check (
    public.app_is_couple_member(couple_id)
    and public.app_can_see_ledger(ledger_id)
  );

-- D7. transactions — couple 成員且（couple 可見或看得到該帳本）
-- select 規則對應 §4.2.8：shared 交易兩人都看得到；自己 personal 帳本只有自己。
-- insert 額外要求 payer_user_id = auth.uid()（需求明列）且看得到該帳本，
-- 避免把交易寫進對方的 personal 帳本（§4.2.8-2：其餘資料只屬一本帳本、一個主人）。
create policy transactions_select_visible
  on public.transactions
  for select
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and (
      visibility_scope = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  );

create policy transactions_insert_own
  on public.transactions
  for insert
  to authenticated
  with check (
    public.app_is_couple_member(couple_id)
    and public.app_can_see_ledger(ledger_id)
    and payer_user_id = auth.uid()
  );

create policy transactions_update_visible
  on public.transactions
  for update
  to authenticated
  using (
    public.app_is_couple_member(couple_id)
    and (
      visibility_scope = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  )
  with check (
    public.app_is_couple_member(couple_id)
    and (
      visibility_scope = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  );

-- D8. audit_logs — 只可 insert、只可讀自己 couple（append-only，§7.3-3）
-- insert 額外要求 actor_user_id = auth.uid()，避免冒用他人身分寫稽核紀錄。
create policy audit_logs_select_own_couple
  on public.audit_logs
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

create policy audit_logs_insert_own_couple
  on public.audit_logs
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and actor_user_id = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- E. 觸發器
-- -----------------------------------------------------------------------------

-- E1. app_set_updated_at() — 更新時 updated_at = now()（§7.1 伺服器時間）
create or replace function public.app_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.app_set_updated_at() is
  '通用 updated_at 觸發器（§7.1）。';

-- E2. app_bump_version() — 更新時 updated_at = now()、version = version + 1（§7.1 樂觀鎖）
create or replace function public.app_bump_version()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.version := coalesce(old.version, 1) + 1;
  return new;
end;
$$;

comment on function public.app_bump_version() is
  '更新時遞增 version 並更新 updated_at，供樂觀鎖使用（§7.1）。';

-- E3. app_check_transaction_visibility() — attribution 與 visibility_scope 一致性
-- 規則（§7.3-12）：
--   personal 帳本 + attribution = self   → visibility_scope 必須 personal
--   personal 帳本 + attribution = shared → visibility_scope 必須 couple
--   trip 帳本                            → visibility_scope 必須 couple
-- 以 security definer 讀 ledgers，避免受呼叫者自身 RLS 影響。
create or replace function public.app_check_transaction_visibility()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ledger_kind text;
begin
  select l.kind
    into v_ledger_kind
  from public.ledgers as l
  where l.id = new.ledger_id;

  if v_ledger_kind is null then
    raise exception 'LEDGER_NOT_FOUND';
  end if;

  if v_ledger_kind = 'trip' then
    if new.visibility_scope <> 'couple' then
      raise exception 'TRIP_LEDGER_REQUIRES_COUPLE_VISIBILITY';
    end if;
    return new;
  end if;

  if new.attribution = 'self' then
    if new.visibility_scope <> 'personal' then
      raise exception 'SELF_TRANSACTION_REQUIRES_PERSONAL_VISIBILITY';
    end if;
  else
    if new.visibility_scope <> 'couple' then
      raise exception 'SHARED_TRANSACTION_REQUIRES_COUPLE_VISIBILITY';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.app_check_transaction_visibility() is
  '檢查 attribution 與 visibility_scope 與 ledger.kind 一致（§7.3-12）；不一致 raise exception。';

-- E4. app_check_trip_ledger_kind() — trips 只能掛在 kind = trip 的 ledger
-- 避免 personal 帳本被當成旅行帳本（§7.2 Trip：ledgerId）。
create or replace function public.app_check_trip_ledger_kind()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ledger_kind text;
begin
  select l.kind
    into v_ledger_kind
  from public.ledgers as l
  where l.id = new.ledger_id;

  if v_ledger_kind is null then
    raise exception 'LEDGER_NOT_FOUND';
  end if;

  if v_ledger_kind <> 'trip' then
    raise exception 'TRIP_REQUIRES_TRIP_LEDGER';
  end if;

  return new;
end;
$$;

comment on function public.app_check_trip_ledger_kind() is
  'trips.ledger_id 必須指向 kind = trip 的 ledger（§7.2 Trip）。';

-- E5. 掛上觸發器
-- 有 version 欄位的表：ledgers / wallets / transactions → app_bump_version。
-- 其餘可更新表：couples / couple_members / trips / categories → app_set_updated_at。
-- audit_logs 為 append-only，不掛 update 觸發器。

create trigger couples_set_updated_at
  before update on public.couples
  for each row execute function public.app_set_updated_at();

create trigger couple_members_set_updated_at
  before update on public.couple_members
  for each row execute function public.app_set_updated_at();

create trigger ledgers_bump_version
  before update on public.ledgers
  for each row execute function public.app_bump_version();

create trigger trips_set_updated_at
  before update on public.trips
  for each row execute function public.app_set_updated_at();

create trigger trips_check_ledger_kind
  before insert or update on public.trips
  for each row execute function public.app_check_trip_ledger_kind();

create trigger wallets_bump_version
  before update on public.wallets
  for each row execute function public.app_bump_version();

create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function public.app_set_updated_at();

create trigger transactions_check_visibility
  before insert or update on public.transactions
  for each row execute function public.app_check_transaction_visibility();

create trigger transactions_bump_version
  before update on public.transactions
  for each row execute function public.app_bump_version();

-- -----------------------------------------------------------------------------
-- F. 索引（需求指定）
-- -----------------------------------------------------------------------------

-- 月結與帳本明細：couple + ledger + 日期
create index transactions_couple_ledger_occurred_idx
  on public.transactions (couple_id, ledger_id, occurred_on);

-- 「我的月度頁」需要快速篩 couple 可見性
create index transactions_couple_visibility_idx
  on public.transactions (couple_id, visibility_scope);

-- 以帳本查錢包
create index wallets_ledger_id_idx
  on public.wallets (ledger_id);

-- 以帳本查分類
create index categories_ledger_id_idx
  on public.categories (ledger_id);

-- -----------------------------------------------------------------------------
-- 驗證提醒（部署後手動執行，本檔不會自動跑）
-- 1. 兩個帳號登入後：app_create_couple() / app_join_couple() 的回傳與錯誤碼。
-- 2. 以 A 帳號 insert 自己的 personal 交易 → B 帳號 select 不到（§4.2.8）。
-- 3. attribution = shared 的交易 → B 帳號 select 得到（visibility_scope = couple）。
-- 4. trip 帳本交易：B 帳號看得到；但 B 帳號不可寫入 A 的 personal 帳本
--    （transactions_insert_own 的 app_can_see_ledger 檢查）。
-- 5. personal 帳本 + attribution = self 卻給 visibility_scope = couple → 觸發器應 raise。
-- 6. 更新任一 ledger → version 應 +1、updated_at 應變動。
-- -----------------------------------------------------------------------------
