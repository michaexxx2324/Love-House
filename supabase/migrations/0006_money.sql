-- =============================================================================
-- LoveHouse 0006：M2 記帳 —— 補齊 0001 延後的表
--
-- 0001 已建好 ledgers / trips / wallets / categories / transactions / audit_logs。
-- 這支只補三個缺的實體（PROJECT.md §7.2）：
--   1. transfer_groups        轉帳分組，讓「過數」的兩筆交易成對（§7.3-1）
--   2. goals                  存錢目標
--   3. fx_rate_snapshots      匯率快照，旅行帳本的匯率可追溯（§4.2.4）
--
-- 為什麼要另開一支而不是改 0001：0001 已在真實專案執行過，
-- 改它不會改變已存在的資料庫，只會造成檔案與現實不一致（§14 決策記錄）。
--
-- 依賴：0001（app_my_couple_id、app_can_see_ledger、app_set_updated_at、app_bump_version）
-- ⚠️ 同 0001/0003/0004：不是 idempotent，重跑會報 already exists。
-- ⚠️ 尚未在真實 Supabase 執行；PGlite 驗證見 scripts/verify-money.mjs。
-- =============================================================================

-- B1. transfer_groups — 一筆轉帳（§7.3-1）
-- 一組 = 兩筆 transactions（from 扣、to 加），兩筆都不計入收支統計。
create table public.transfer_groups (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  from_wallet_id uuid not null references public.wallets (id),
  to_wallet_id uuid not null references public.wallets (id),
  amount_minor bigint not null,
  fee_minor bigint not null default 0,
  occurred_on date not null,
  note text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transfer_groups_amount_check check (amount_minor > 0),
  constraint transfer_groups_fee_check check (fee_minor >= 0),
  constraint transfer_groups_distinct_wallets check (from_wallet_id <> to_wallet_id)
);

comment on table public.transfer_groups is
  '轉帳分組（§7.2 TransferGroup）。成對交易的共同父節點，讓月結可以整組排除（§7.3-1）。';
comment on column public.transfer_groups.amount_minor is
  '轉出金額（最小單位整數，§7.3-4）；手續費另計，不併入 amount。';
comment on column public.transfer_groups.fee_minor is
  '手續費（最小單位）。屬於支出，但要與轉帳本金分開呈現。';

create index transfer_groups_couple_idx on public.transfer_groups (couple_id, occurred_on);

alter table public.transfer_groups enable row level security;

-- 只能看到自己 couple、而且兩個錢包都看得到的轉帳。
create policy transfer_groups_select_visible on public.transfer_groups
  for select to authenticated
  using (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1 from public.wallets w
      where w.id = from_wallet_id and public.app_can_see_ledger(w.ledger_id)
    )
  );

create policy transfer_groups_insert_own on public.transfer_groups
  for insert to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and exists (
      select 1 from public.wallets w
      where w.id = from_wallet_id and public.app_can_see_ledger(w.ledger_id)
    )
  );

create policy transfer_groups_update_visible on public.transfer_groups
  for update to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

create trigger transfer_groups_bump_version
  before update on public.transfer_groups
  for each row execute function public.app_bump_version();

-- 0001 因為轉帳表延後而沒有 FK，現在補上（§7.2）。
alter table public.transactions
  add constraint transactions_transfer_group_fk
  foreign key (transfer_group_id) references public.transfer_groups (id) on delete set null;

-- B2. goals — 存錢目標（§4.2.2、§7.2）
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  ledger_id uuid not null references public.ledgers (id) on delete cascade,
  owner_user_id uuid not null,
  name text not null,
  target_minor bigint not null,
  saved_minor bigint not null default 0,
  currency text not null default 'HKD',
  target_date date,
  linked_wallet_id uuid references public.wallets (id) on delete set null,
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint goals_name_check check (char_length(name) between 1 and 120),
  constraint goals_target_check check (target_minor > 0),
  constraint goals_saved_check check (saved_minor >= 0)
);

comment on table public.goals is
  '存錢目標（§7.2 Goal）。屬於個人帳本，跟著 ledger 的可見性（§4.2.8）。';
comment on column public.goals.saved_minor is
  '已存金額。與錢包餘額的關係由應用層決定（可綁定 linked_wallet_id 自動顯示）。';

create index goals_ledger_idx on public.goals (ledger_id, archived);

alter table public.goals enable row level security;

create policy goals_select_visible on public.goals
  for select to authenticated
  using (couple_id = public.app_my_couple_id() and public.app_can_see_ledger(ledger_id));

create policy goals_insert_own on public.goals
  for insert to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_user_id = auth.uid()
    and public.app_can_see_ledger(ledger_id)
  );

create policy goals_update_visible on public.goals
  for update to authenticated
  using (couple_id = public.app_my_couple_id() and public.app_can_see_ledger(ledger_id))
  with check (couple_id = public.app_my_couple_id());

create trigger goals_bump_version
  before update on public.goals
  for each row execute function public.app_bump_version();

-- B3. fx_rate_snapshots — 匯率快照（§4.2.4）
-- 記帳當下的匯率存一份，日後匯率變動不影響歷史帳；source 讓「手動／旅行固定／API」可追溯。
create table public.fx_rate_snapshots (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  base_currency text not null,
  quote_currency text not null,
  rate numeric(18, 8) not null,
  source text not null,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fx_rate_snapshots_source_check check (source in ('manual', 'trip-fixed', 'api')),
  constraint fx_rate_snapshots_rate_check check (rate > 0),
  constraint fx_rate_snapshots_pair_check check (base_currency <> quote_currency)
);

comment on table public.fx_rate_snapshots is
  '匯率快照（§7.2 FxRateSnapshot）。source 區分 manual（逐筆覆寫）/ trip-fixed（旅行固定）/ api（即時）。';
comment on column public.fx_rate_snapshots.rate is
  '1 base_currency = rate quote_currency。記帳當下寫入，之後不更新（§4.2.4 歷史不可變）。';

create index fx_rate_snapshots_pair_idx
  on public.fx_rate_snapshots (couple_id, base_currency, quote_currency, fetched_at desc);

alter table public.fx_rate_snapshots enable row level security;

create policy fx_rate_snapshots_select_own on public.fx_rate_snapshots
  for select to authenticated
  using (couple_id = public.app_my_couple_id());

create policy fx_rate_snapshots_insert_own on public.fx_rate_snapshots
  for insert to authenticated
  with check (couple_id = public.app_my_couple_id());

create trigger fx_rate_snapshots_set_updated_at
  before update on public.fx_rate_snapshots
  for each row execute function public.app_set_updated_at();

-- =============================================================================
-- 已知缺口（刻意不在這支擴大範圍）
--   G1. import_jobs / ocr_jobs / sync_cursors 仍未建立（M5 匯入與同步時再補）。
--   G2. transfer_groups 只檢查「來源錢包看得到」；目標錢包的可見性由應用層保證。
--   G3. goals.saved_minor 由應用層維護，沒有 DB 層的「自動跟著交易變動」。
-- =============================================================================
