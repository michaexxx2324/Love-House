-- =============================================================================
-- LoveHouse 0007：存錢目標存款（GoalDeposit）
--
-- 對應 PROJECT.md
--   §4.2.2 本地記帳「存錢目標：目標金額、期限、進度」（屬於個人帳本）
--   §7.2   實體 Goal（0006 已建）＋ 本支新增的存款紀錄表
--   §7.3   關鍵約束：1（轉帳成對／不計入收支）、2（餘額由交易計算）、
--          4（最小單位整數）、6（歷史不可孤兒化）、7（一筆交易只屬一本帳本）
--
-- 這支做三件事：
--   1. goals 補 visibility（personal / couple）——目標可以是私人或兩人共同
--   2. 新表 goal_deposits：每次存入／提出各一列，並連帶一筆轉帳交易
--   3. goal_deposits 的 RLS；同時把 goals 的讀寫政策補上共同目標的情況
--
-- 為什麼 goals 政策也要改（不在原需求逐條列出的部分）：
--   §4.2.2 說目標屬於個人帳本，所以共同目標仍然放在建立者的 personal ledger。
--   0006 的 goals_select_visible 只認 app_can_see_ledger(ledger_id)，對方的
--   personal ledger 看不到；若只改 goal_deposits，B 會連共同目標都看不到，
--   共同目標的存款也跟著看不到。因此這裡把可見性改成
--   「couple 成員 且（visibility = 'couple' 或看得到該帳本）」，
--   個人目標仍是只有本人看得到（§4.2.8 三條硬規則）。
--
-- 依賴：0001（app_my_couple_id、app_can_see_ledger、app_set_updated_at）、
--       0006（goals、transactions）
-- ⚠️ 同 0001/0003/0004/0006：不是 idempotent，重跑會報 already exists。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-goal-deposits.mjs。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. goals.visibility — 私人目標／共同目標（§4.2.8、§7.2 Goal）
-- 既有列一律視為 personal（預設值），不會因加欄位而意外公開。
-- -----------------------------------------------------------------------------
alter table public.goals
  add column visibility text not null default 'personal'
  check (visibility in ('personal', 'couple'));

comment on column public.goals.visibility is
  '目標可見性：personal＝只有本人、couple＝兩人都看得到（§4.2.8、§7.2 Goal）。';

-- 0006 的政策先移除再重建，讓 visibility 參與判斷（詳見檔頭說明）。
drop policy if exists goals_select_visible on public.goals;
create policy goals_select_visible on public.goals
  for select to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and (
      visibility = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  );

drop policy if exists goals_update_visible on public.goals;
create policy goals_update_visible on public.goals
  for update to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and (
      visibility = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  )
  with check (
    couple_id = public.app_my_couple_id()
    and (
      visibility = 'couple'
      or public.app_can_see_ledger(ledger_id)
    )
  );

-- -----------------------------------------------------------------------------
-- B. goal_deposits — 一筆存入／提出（§4.2.2 進度、§7.3-1/2/4/7）
--
-- 金錢語意（types.ts 的 GoalDeposit／GoalDepositDraft 已定）：
--   - amount_minor 正數＝存入、負數＝提出，不可為 0。
--   - 每筆紀錄連帶一筆 kind = 'transfer' 的交易：
--       存入 → 交易 amount_minor 為負（錢從錢包轉出）
--       提出 → 交易 amount_minor 為正（錢轉回錢包）
--     轉帳不計入收支統計（§7.3-1），所以月結不受影響。
--   - transaction_id 先 insert 再回填；交易若在補償流程被刪，FK 會設回 null
--     （GoalDeposit.transactionId 的 nullable 契約）。
--   - 餘額仍然只由「期初 + Σ交易」計算（§7.3-2）；saved_minor 是目標的進度，
--     由應用層在同一次操作更新（0006 G3，本支不改成 DB 觸發器）。
-- -----------------------------------------------------------------------------
create table public.goal_deposits (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  goal_id uuid not null references public.goals (id) on delete cascade,
  wallet_id uuid not null references public.wallets (id),
  transaction_id uuid references public.transactions (id) on delete set null,
  amount_minor bigint not null,
  occurred_on date not null,
  note text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goal_deposits_amount_nonzero check (amount_minor <> 0)
);

comment on table public.goal_deposits is
  '存錢目標的存款／提出紀錄（§4.2.2、§7.2 Goal）。正數存入、負數提出；每筆連帶一筆轉帳交易（§7.3-1 不計入收支）。';
comment on column public.goal_deposits.amount_minor is
  '最小單位整數（§7.3-4）：正數＝存入、負數＝提出，不可為 0。';
comment on column public.goal_deposits.transaction_id is
  '連帶產生的轉帳交易；交易若不存在（補償刪除）時為 null。FK on delete set null。';
comment on column public.goal_deposits.wallet_id is
  '存款來源／提出目的錢包；交易記在這本錢包所屬的帳本（§7.3-7）。';
comment on column public.goal_deposits.created_by is
  '操作者 auth.uid()；與交易的 payer_user_id 同一個人。';

-- 目標詳情頁的歷史：同一天可能多筆，再用 created_at 決勝（新到舊）。
create index goal_deposits_goal_occurred_idx
  on public.goal_deposits (goal_id, occurred_on desc);

alter table public.goal_deposits enable row level security;

-- 2026-12-03 的 visibility 語意：
--   - 私人目標（visibility = 'personal'）只有目標主人看得到、存得到；
--     對方連 goals 那一列都讀不到，所以下面的 exists 自然為 false。
--   - 共同目標（visibility = 'couple'）兩人都看得到、都可存入／提出。
--   - 仍要求 couple 邊界，避免跨 couple 讀寫（§6.10）。
create policy goal_deposits_select_visible on public.goal_deposits
  for select to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1
      from public.goals g
      where g.id = goal_id
        and (
          g.visibility = 'couple'
          or public.app_can_see_ledger(g.ledger_id)
        )
    )
  );

create policy goal_deposits_insert_visible on public.goal_deposits
  for insert to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1
      from public.goals g
      where g.id = goal_id
        and (
          g.visibility = 'couple'
          or public.app_can_see_ledger(g.ledger_id)
        )
    )
  );

-- update 只給「回填 transaction_id」與日後修正用；delete 是補償流程用的
-- （插入交易失敗時刪掉剛建立的存款紀錄，見 goals.ts deposit）。
create policy goal_deposits_update_visible on public.goal_deposits
  for update to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1
      from public.goals g
      where g.id = goal_id
        and (
          g.visibility = 'couple'
          or public.app_can_see_ledger(g.ledger_id)
        )
    )
  )
  with check (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1
      from public.goals g
      where g.id = goal_id
        and (
          g.visibility = 'couple'
          or public.app_can_see_ledger(g.ledger_id)
        )
    )
  );

create policy goal_deposits_delete_visible on public.goal_deposits
  for delete to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1
      from public.goals g
      where g.id = goal_id
        and (
          g.visibility = 'couple'
          or public.app_can_see_ledger(g.ledger_id)
        )
    )
  );

create trigger goal_deposits_set_updated_at
  before update on public.goal_deposits
  for each row execute function public.app_set_updated_at();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. saved_minor 仍由應用層維護（0006 G3）；存款／交易／進度三步的一致性
--       由 src/data/repos/goals.ts 的補償流程保證，不是 DB 交易。
--   G2. 存款的幣別沿用錢包幣別、fx_rate 固定 1（交易契約如此），
--       目標幣別與錢包幣別不同時，saved_minor 直接加原幣金額；換算規則未定。
--   G3. 共同目標仍掛在建立者的 personal ledger；對方在「我的目標」清單看不到
--       它（清單查詢仍以 ledger_id 過濾），目前要靠目標詳情／存款紀錄進入。
-- =============================================================================
