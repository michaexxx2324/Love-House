-- =============================================================================
-- LoveHouse — 0003_calendar.sql
-- M1 資料庫遷移：日曆（CalendarEvent / EventException）schema 與 RLS
--
-- 這份檔案的狀態
--   ※ 「未在真實 Supabase 上執行過」；本次以 PGlite 離線驗證語法與 RLS 行為
--     （scripts/verify-calendar.mjs）。PGlite 不是 Supabase，不能取代真機驗證。
--
-- 前提
--   - 0001_init.sql 已執行：public.couples、gen_random_uuid()、
--     app_my_couple_id()、app_set_updated_at()、app_bump_version() 都在該檔。
--   - 0002_grants.sql 已執行：authenticated 的表權限與 default privileges。
--
-- 範圍
--   只建「日曆」兩張表。Attachment（§7.2）仍排在後續遷移；本檔的
--   calendar_events 不持有附件欄位，附件以 owner_type / owner_id 反向指向。
--
-- 對應 PROJECT.md
--   §4.1   日曆需求：建立事件（跨日／跨月／跨年、全日 vs 指定時間、時區以本機
--          為準）、備註、一鍵重複、區分「只刪這一次」與「刪除全部」、共用日曆
--   §4.2.8 可見性：日曆兩人共享（Q26 已確認，與私人帳本不同）
--   §6.2   同步策略 B：updatedAt（伺服器時間）＋ version 樂觀鎖
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §7.1   共同規範：id / created_at / updated_at / version / deleted_at
--   §7.2   實體：CalendarEvent（visibilityScope = couple）、EventException
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--   §9     M1 日曆（共用）：另一部機即時看到
--
-- 風格（沿用 0001）
--   - 識別字全部小寫，SQL 關鍵字全部小寫。
--   - 時間一律 timestamptz + now()（伺服器時間，§7.1）。
--   - 日曆的「日期」與「時間」刻意拆成 date + time 兩個欄位，不用 timestamptz：
--     兩人在同一時區，拆開後跨日、全日事件、每週重複都不必處理 DST
--     （對應 src/data/repos/types.ts「日曆（M1）」段落）。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. 資料表
-- 兩張表共同規範（§7.1）：id uuid、created_at / updated_at timestamptz。
-- calendar_events 另有 version（樂觀鎖，§6.2）與 deleted_at（軟刪除，§4.1）。
-- -----------------------------------------------------------------------------

-- A1. calendar_events — 日曆事件（§7.2 CalendarEvent，visibilityScope = couple）
-- 日曆兩人共享（§4.2.8、Q26）：couple_id 是 RLS 的唯一邊界，owner_id 只記錄
-- 誰建立，不用來限制可見性。
-- 重複規則以 jsonb 存原始規則（RRULE 的極小子集），展開由
-- src/lib/recurrence.ts 的純函式負責；資料庫不解析、不展開。
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  owner_id uuid not null,
  title text not null,
  notes text,
  starts_on date not null,
  starts_at time,
  ends_on date,
  ends_at time,
  all_day boolean not null default false,
  recurrence jsonb,
  version integer not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- §4.1 建立事件：標題不可空白，長度 1..200
  constraint calendar_events_title_length_check check (
    char_length(title) between 1 and 200
  ),
  -- §4.1 跨日事件：結束日期不得早於起始日期（ends_on 為 null 表示同日）
  constraint calendar_events_ends_on_check check (
    ends_on is null or ends_on >= starts_on
  ),
  -- §4.1 全日 vs 指定時間：
  --   - 有結束時間就必須有開始時間（全日事件的兩個時間欄都是 null）；
  --   - 同日（ends_on 為 null 或等於 starts_on）時，結束時間不得早於開始時間。
  constraint calendar_events_ends_at_check check (
    ends_at is null
    or (
      starts_at is not null
      and (
        (ends_on is not null and ends_on > starts_on)
        or ends_at >= starts_at
      )
    )
  )
);

comment on table public.calendar_events is
  '日曆事件（§7.2 CalendarEvent）。日曆兩人共享（§4.2.8、Q26），couple_id 即 RLS 邊界（§6.10）。';
comment on column public.calendar_events.couple_id is
  '事件所屬的 couple；RLS 以 couple_id = app_my_couple_id() 判斷可見性（§4.2.8、§6.10）。';
comment on column public.calendar_events.owner_id is
  '建立者 auth.uid()。只記錄來源，不限制可見性（日曆共享）；insert 時政策要求等於 auth.uid()。';
comment on column public.calendar_events.title is
  '事件標題，1..200 字（§4.1 建立事件）。';
comment on column public.calendar_events.notes is
  '備註，可為 null；允許長文本與換行（§4.1 備註）。';
comment on column public.calendar_events.starts_on is
  '起始日期 YYYY-MM-DD；時區以本機為準（§4.1）。';
comment on column public.calendar_events.starts_at is
  '開始時間 HH:MM；全日事件為 null（§4.1 全日 vs 指定時間）。';
comment on column public.calendar_events.ends_on is
  '結束日期；null 表示與 starts_on 同日（§4.1 跨日事件）。';
comment on column public.calendar_events.ends_at is
  '結束時間 HH:MM；同日時不得早於 starts_at（§4.1）。';
comment on column public.calendar_events.all_day is
  '是否全日；全日事件 starts_at / ends_at 皆為 null（§4.1）。';
comment on column public.calendar_events.recurrence is
  '重複規則 jsonb（freq / interval / byWeekday / until / count）；只支援子集，展開在 src/lib/recurrence.ts（§4.1 一鍵重複）。';
comment on column public.calendar_events.version is
  '樂觀鎖版本（§6.2）；由 app_bump_version() 在 update 時 +1。';
comment on column public.calendar_events.deleted_at is
  '軟刪除（§7.1）；對應「刪除全部」（§4.1）。單日取消存 event_exceptions，不動本表。';

-- A2. event_exceptions — 只刪這一次（§4.1「只刪這一次」vs「刪除全部」）
-- 目前只有 kind = 'cancelled'；未來若要支援「改時間」再擴充 kind 的 check。
-- unique (event_id, occurrence_date) 讓同一天重複取消冪等（upsert on conflict）。
create table public.event_exceptions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  event_id uuid not null references public.calendar_events (id) on delete cascade,
  occurrence_date date not null,
  kind text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_exceptions_kind_check check (kind = 'cancelled'),
  constraint event_exceptions_event_occurrence_key unique (event_id, occurrence_date)
);

comment on table public.event_exceptions is
  '單次發生例外（§7.2 EventException）。對應「只刪這一次」（§4.1）；刪整個系列用 calendar_events.deleted_at。';
comment on column public.event_exceptions.couple_id is
  '與事件相同的 couple；RLS 以 couple_id = app_my_couple_id() 判斷（§4.2.8、§6.10）。';
comment on column public.event_exceptions.event_id is
  '被例外處理的事件；刪事件時 cascade 刪除（§4.1 刪除事件時附件是否一併刪的原則：一起清掉）。';
comment on column public.event_exceptions.occurrence_date is
  '被取消的那一天 YYYY-MM-DD（§4.1）。';
comment on column public.event_exceptions.kind is
  '例外種類；目前僅 cancelled（§4.1「只刪這一次」）。';
comment on constraint event_exceptions_event_occurrence_key on public.event_exceptions is
  '同一事件同一天只能有一筆例外；cancelOccurrence 以 upsert on conflict 依賴它（§4.1、§6.2）。';

-- -----------------------------------------------------------------------------
-- B. RLS（Row Level Security）
-- 原則：每張表都 enable RLS；可見性一律由資料庫判斷（§6.10）。
-- 日曆兩人共享（§4.2.8、Q26），因此政策條件只有 couple 邊界，沒有 owner 邊界；
-- 唯一的 owner 檢查是 insert 時 owner_id 必須是本人（防冒用他人身分建立）。
-- -----------------------------------------------------------------------------

alter table public.calendar_events enable row level security;
alter table public.event_exceptions enable row level security;

-- B1. calendar_events — 同 couple 成員可 select / insert / update / delete
-- select / update / delete 對應 §4.2.8「日曆：兩人（未變）」與 Q26；
-- update 沒有 owner 限制，因為日曆是共享編輯（與 §4.2.5-5 共享交易可互改同一原則）。
-- insert 額外要求 owner_id = auth.uid()，避免以對方身分建立事件。
create policy calendar_events_select_couple
  on public.calendar_events
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy calendar_events_select_couple on public.calendar_events is
  '日曆兩人共享：同 couple 成員可讀（§4.2.8、Q26、§6.10）。';

create policy calendar_events_insert_couple
  on public.calendar_events
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
  );

comment on policy calendar_events_insert_couple on public.calendar_events is
  '只能寫入自己的 couple，且 owner_id 必須是本人（§4.2.8、§6.10）。';

create policy calendar_events_update_couple
  on public.calendar_events
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy calendar_events_update_couple on public.calendar_events is
  '日曆共享編輯：同 couple 成員可改，但不可把事件搬到別的 couple（§4.2.8、§6.10）。';

create policy calendar_events_delete_couple
  on public.calendar_events
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy calendar_events_delete_couple on public.calendar_events is
  '同 couple 成員可刪除；應用層走軟刪除 deleted_at（§4.1、§7.1）。';

-- B2. event_exceptions — 與事件相同的 couple 邊界（§4.2.8、§6.10）
create policy event_exceptions_select_couple
  on public.event_exceptions
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy event_exceptions_select_couple on public.event_exceptions is
  '日曆兩人共享：同 couple 成員可讀取消紀錄（§4.2.8、Q26）。';

create policy event_exceptions_insert_couple
  on public.event_exceptions
  for insert
  to authenticated
  with check (couple_id = public.app_my_couple_id());

comment on policy event_exceptions_insert_couple on public.event_exceptions is
  '只能寫入自己的 couple（§4.2.8、§6.10）。';

create policy event_exceptions_update_couple
  on public.event_exceptions
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy event_exceptions_update_couple on public.event_exceptions is
  'upsert on conflict 需要 update 權限；僅限同 couple（§4.2.8、§6.2）。';

create policy event_exceptions_delete_couple
  on public.event_exceptions
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy event_exceptions_delete_couple on public.event_exceptions is
  '同 couple 成員可刪除例外紀錄（§4.2.8）。';

-- -----------------------------------------------------------------------------
-- C. 觸發器
-- 重用 0001 的 app_bump_version()，不重定義（§7.1、§6.2）。
-- 「刪除或取消」不需要額外觸發器：軟刪除只是一般 update，單日取消是
-- event_exceptions 的一筆 insert / upsert（§4.1）。
-- -----------------------------------------------------------------------------

-- C1. calendar_events：update 時 updated_at = now()、version = version + 1
create trigger calendar_events_bump_version
  before update on public.calendar_events
  for each row execute function public.app_bump_version();

comment on trigger calendar_events_bump_version on public.calendar_events is
  'update 時遞增 version 並更新 updated_at，供樂觀鎖使用（§6.2、§7.1）。';

-- C2. event_exceptions：update 時 updated_at = now()
-- 這張表刻意沒有 version：取消某一天是冪等操作，unique 已足以防重複。
create trigger event_exceptions_set_updated_at
  before update on public.event_exceptions
  for each row execute function public.app_set_updated_at();

comment on trigger event_exceptions_set_updated_at on public.event_exceptions is
  'update 時更新 updated_at（§7.1）；此表無樂觀鎖需求。';

-- -----------------------------------------------------------------------------
-- D. 索引（需求指定）
-- -----------------------------------------------------------------------------

-- 月視圖／範圍查詢：couple + 起始日（§4.1 日曆）
create index calendar_events_couple_starts_on_idx
  on public.calendar_events (couple_id, starts_on);

-- 列表一律過濾 deleted_at is null（§4.1 軟刪除、§6.2 同步）
create index calendar_events_couple_deleted_at_idx
  on public.calendar_events (couple_id, deleted_at);

-- 以事件查取消紀錄（§4.1「只刪這一次」）
create index event_exceptions_event_id_idx
  on public.event_exceptions (event_id);

-- -----------------------------------------------------------------------------
-- 驗證提醒（部署後手動執行，本檔不會自動跑）
-- scripts/verify-calendar.mjs 已在 PGlite 驗過下列項目：
-- 1. 兩張表可建立，且 row level security 已啟用。
-- 2. A 建立的事件，B（同 couple）select 得到（§4.2.8、Q26）。
-- 3. B 可改 A 的事件（共享編輯），version 1 → 2（§6.2）。
-- 4. 以舊 version 更新會影響 0 列（樂觀鎖，§6.2）。
-- 5. B 不可把事件的 couple_id 搬到別的 couple、也不可寫入別的 couple。
-- 6. event_exceptions 的 unique (event_id, occurrence_date) 生效。
-- 7. 軟刪除後 deleted_at is null 的列表查不到該事件。
-- 仍須在真實 Supabase 上驗證：RLS 的 JWT 來源、anon / authenticated 預設權限、
-- PostgREST 對 jsonb / time / date 的回傳格式（§10-R17）。
-- -----------------------------------------------------------------------------
