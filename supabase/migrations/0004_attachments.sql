-- =============================================================================
-- LoveHouse — 0004_attachments.sql
-- M1 資料庫遷移：日曆事件附件（Attachment，方案 B）的「中介資料」schema 與 RLS
--
-- 這份檔案的狀態
--   ※ 「未在真實 Supabase 上執行過」；本次以 PGlite 離線驗證語法與 RLS 行為
--     （scripts/verify-attachments.mjs）。
--   ※ 只建「中介資料」：誰、哪個事件、哪個雲端物件、大小與尺寸。
--     檔案位元組不在 PostgreSQL，而在 Storage bucket；bucket 與物件層 RLS
--     在 0005_storage.sql（那支只能在真實 Supabase 跑，見該檔開頭）。
--
-- 前提
--   - 0001_init.sql 已執行：public.couples、gen_random_uuid()、app_my_couple_id()。
--   - 0002_grants.sql 已執行：authenticated 的表權限與 default privileges。
--   - 0003_calendar.sql 已執行：calendar_events（附件掛在事件上，靠 event_id 外鍵）。
--
-- 範圍與已定決策（PROJECT.md §6.12「附件【已定：納入 M1，採用方案 B】」）
--   - 原圖只留在拍照那部手機，不上傳
--   - 上傳的是壓縮版（目標 <= 300 KB）；本表只記 bytes，不存位元組
--   - 對方打開事件時才用短效簽名 URL 下載（lazy download，§6.12）
--   - 刪事件時一併清理雲端（§6.12）；DB 端的 event_id cascade 只能保證中介
--     資料不孤兒化，Storage 物件仍須由 app 層先刪（見表註解）
--   - 文件（PDF 等）不在 M1 範圍 → 不建 kind / document 相關欄位
--
-- 對應 PROJECT.md
--   §4.1   日曆需求（附件屬事件的一部分）
--   §4.2.8 可見性：日曆兩人共享（Q26），附件跟著事件走
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §6.12  同步與附件：方案 B（本機原圖 + 雲端壓縮版 + 按需下載）
--   §7.1   共同規範：id / created_at / deleted_at
--          例外：本表「沒有 version、也沒有 updated_at」——中介資料建立後
--          只有 deleted_at 會變（軟刪除），沒有樂觀鎖與「編輯附件」的需求，
--          掛 app_bump_version / app_set_updated_at 只會製造假的版本號。
--   §7.2   實體：Attachment
--   §8 架構紀律 8：建表與 RLS 政策必須在同一個 migration
--
-- 風格（沿用 0001 / 0003）
--   - 識別字全部小寫，SQL 關鍵字全部小寫。
--   - 時間一律 timestamptz + now()（伺服器時間，§7.1）。
--   - 每張表都 enable row level security；可見性一律由資料庫判斷。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. 資料表
-- -----------------------------------------------------------------------------

-- A1. calendar_event_attachments — 事件附件中介資料（§7.2 Attachment）
-- 日曆兩人共享（§4.2.8、Q26）：couple_id 是 RLS 的唯一邊界，owner_id 只記錄
-- 「誰上傳」，不用來限制可見性（對方要能下載）。
-- storage_path 唯一：同一個雲端物件只能有一列中介資料，避免重複插入造成
-- 「一列刪了、另一列還指著同一個檔案」的不一致。
create table public.calendar_event_attachments (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples (id) on delete cascade,
  event_id uuid not null references public.calendar_events (id) on delete cascade,
  owner_id uuid not null,
  storage_path text not null unique,
  mime text not null,
  bytes bigint not null,
  width integer,
  height integer,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  -- 空檔案沒有意義；也讓「上傳成功但 bytes 記成 0」在資料庫層現形。
  constraint calendar_event_attachments_bytes_check check (bytes > 0)
);

comment on table public.calendar_event_attachments is
  '日曆事件附件中介資料（§7.2 Attachment、§6.12 方案 B）。檔案本體在 Storage bucket calendar-attachments；日曆共享（§4.2.8），couple_id 即 RLS 邊界（§6.10）。';

comment on column public.calendar_event_attachments.couple_id is
  '附件所屬的 couple；RLS 以 couple_id = app_my_couple_id() 判斷可見性（§4.2.8、§6.10）。event_id 是否屬於同一個 couple 目前沒有資料庫層檢查（見本檔結尾「已知缺口」）。';

comment on column public.calendar_event_attachments.event_id is
  '附件掛在哪個事件；on delete cascade 保證事件真的被刪掉時中介資料不孤兒化（§6.12「刪事件時一併刪雲端」的 DB 半邊）。注意：cascade 不會刪 Storage 物件，雲端清理要由 app 層先做（src/data/repos/attachments.ts remove）。';

comment on column public.calendar_event_attachments.owner_id is
  '上傳者 auth.uid()。只記錄來源，不限制可見性（日曆共享，§4.2.8）；insert 時政策要求等於 auth.uid()。';

comment on column public.calendar_event_attachments.storage_path is
  'bucket 內的物件路徑，格式 coupleId/eventId/<uuid>.<ext>；唯一。第一層資料夾必須是 couple_id，Storage 政策以路徑即權限判斷（見 0005_storage.sql）。';

comment on column public.calendar_event_attachments.mime is
  '壓縮版的 MIME type（例如 image/jpeg）；上傳時一併作為 Content-Type（§6.12）。';

comment on column public.calendar_event_attachments.bytes is
  '壓縮版大小（bytes），必須 > 0（§6.12 目標 <= 300 KB；上限由壓縮步驟控制，不由資料庫限制）。';

comment on column public.calendar_event_attachments.width is
  '像素寬；非圖片或無法取得時為 null。';

comment on column public.calendar_event_attachments.height is
  '像素高；非圖片或無法取得時為 null。';

comment on column public.calendar_event_attachments.created_at is
  '上傳時間（伺服器時間，§7.1）。';

comment on column public.calendar_event_attachments.deleted_at is
  '軟刪除（§7.1）。列表與下載一律過濾 deleted_at is null；實際物件由 remove() 先刪 Storage 再標記本欄。';

comment on constraint calendar_event_attachments_bytes_check on public.calendar_event_attachments is
  '附件大小必須 > 0（空檔案不可能是有效的壓縮版）。';

-- -----------------------------------------------------------------------------
-- B. RLS（Row Level Security）
-- 原則：每張表都 enable RLS；可見性一律由資料庫判斷（§6.10）。
-- 日曆兩人共享（§4.2.8、Q26）→ 政策只有 couple 邊界，沒有 owner 邊界；
-- 唯一的 owner 檢查是 insert 時 owner_id 必須是本人（防冒用對方身分上傳）。
-- 為什麼 update 也開放給同 couple 成員：remove() 的軟刪除是一般 update，
-- 而且日曆本身是共享編輯（0003 的 calendar_events_update_couple）。
-- -----------------------------------------------------------------------------

alter table public.calendar_event_attachments enable row level security;

-- B1. select — 同 couple 成員可讀（對方要能列出附件並換簽名 URL，§4.2.8）
create policy calendar_event_attachments_select_couple
  on public.calendar_event_attachments
  for select
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy calendar_event_attachments_select_couple on public.calendar_event_attachments is
  '日曆兩人共享：同 couple 成員可讀附件中介資料（§4.2.8、Q26、§6.10）。';

-- B2. insert — 只能寫入自己的 couple，且 owner_id 必須是本人
create policy calendar_event_attachments_insert_couple
  on public.calendar_event_attachments
  for insert
  to authenticated
  with check (
    couple_id = public.app_my_couple_id()
    and owner_id = auth.uid()
  );

comment on policy calendar_event_attachments_insert_couple on public.calendar_event_attachments is
  '只能寫入自己的 couple，且 owner_id 必須是本人（§4.2.8、§6.10）。';

-- B3. update — 同 couple 可改（軟刪除 deleted_at），但不可搬到別的 couple
create policy calendar_event_attachments_update_couple
  on public.calendar_event_attachments
  for update
  to authenticated
  using (couple_id = public.app_my_couple_id())
  with check (couple_id = public.app_my_couple_id());

comment on policy calendar_event_attachments_update_couple on public.calendar_event_attachments is
  '同 couple 成員可軟刪除（deleted_at），但不可把附件搬到別的 couple（§4.2.8、§6.10）。';

-- B4. delete — 同 couple 可硬刪；應用層走軟刪除（remove()），此政策留給清理與合規
create policy calendar_event_attachments_delete_couple
  on public.calendar_event_attachments
  for delete
  to authenticated
  using (couple_id = public.app_my_couple_id());

comment on policy calendar_event_attachments_delete_couple on public.calendar_event_attachments is
  '同 couple 成員可硬刪（清理用）；正常流程走 remove() 的軟刪除（§7.1）。';

-- -----------------------------------------------------------------------------
-- C. 觸發器
-- 刻意不掛：本表沒有 version（無樂觀鎖）也沒有 updated_at（§7.1 在此表的
-- 例外，見檔頭說明）。軟刪除只是一般的 update，不需要額外觸發器。
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- D. 索引（需求指定）
-- -----------------------------------------------------------------------------

-- 以事件查附件：一次 listByEvents 用 in (event_id) 取回（避免 N+1）
create index calendar_event_attachments_event_id_idx
  on public.calendar_event_attachments (event_id);

-- 列表一律過濾 couple + deleted_at is null（§6.2 同步、§7.1 軟刪除）
create index calendar_event_attachments_couple_deleted_at_idx
  on public.calendar_event_attachments (couple_id, deleted_at);

-- -----------------------------------------------------------------------------
-- 驗證提醒（部署後手動執行，本檔不會自動跑）
-- scripts/verify-attachments.mjs 已在 PGlite 驗過下列項目：
-- 1. 表可建立，row level security 已啟用，select / insert / update / delete
--    四條政策都存在，兩個索引都存在。
-- 2. A 上傳的中介資料，B（同 couple）看得到（§4.2.8、Q26）。
-- 3. B 不可用 A 當 owner_id 插入（RLS with check）。
-- 4. 軟刪除（deleted_at = now()）後，deleted_at is null 的列表查不到；
--    資料列本身還在（是軟刪除，不是硬刪除）。
-- 5. 刪除事件列 → event_id cascade 連帶刪掉附件中介資料。
-- 6. storage_path 唯一、bytes > 0 生效。
-- 仍須在真實 Supabase 上驗證（0005_storage.sql 上線後）：
-- - 兩支手機各登入一個帳號：A 上傳、B 用 createSignedUrl 下載成功；
-- - B 試圖上傳到「別的 couple 的資料夾前綴」→ Storage 政策應拒絕；
-- - 刪事件時 app 是否先刪 Storage 物件（cascade 只清中介資料，不刪檔案）。
-- 已知缺口（刻意不在本檔擴大範圍）：
-- G1. RLS 只檢查 couple_id，沒有檢查 event_id 所指事件是否屬於同一 couple；
--     外鍵只保證事件存在。目前靠 app 流程（事件先經 RLS 才拿得到 id）隱含
--     保證；若要資料庫層強制，需另加觸發器或把 event_id 也納入政策子查詢，
--     屬後續 migration（改動範圍不同，不在 0004 內順手做）。
-- -----------------------------------------------------------------------------
