-- =============================================================================
-- LoveHouse — 0005_storage.sql
-- M1：日曆附件 Storage bucket 與物件層 RLS（僅適用真實 Supabase）
--
-- #############################################################################
-- # 這支只能在真實 Supabase 跑，不能、也沒有進 PGlite 驗證。                    #
-- #############################################################################
--
-- 為什麼不能在 PGlite 驗證
--   - storage schema（storage.buckets / storage.objects / storage.foldername()）
--     是 Supabase Storage 服務提供的物件，不是 PostgreSQL 內建。
--   - PGlite 是純 Postgres（WASM），沒有 storage schema；執行本檔第一句
--     `insert into storage.buckets ...` 就會得到
--     `schema "storage" does not exist`。
--   - 因此 scripts/verify-attachments.mjs 刻意只跑 0001→0004，跳過本檔；
--     本檔的錯誤只能靠真實 Supabase 專案驗證（Supabase SQL Editor 或
--     `supabase db push`）。沒有在 PGlite 跑過 ≠ 本檔語法有問題，也
--     ≠ 已在真實 Supabase 驗證過；正確狀態是「尚未在任何環境執行過」。
--
-- 執行前提
--   - 0001_init.sql：public.app_my_couple_id()，且已 grant execute 給 authenticated。
--   - 0004_attachments.sql：中介資料表（bucket 與表的 storage_path 必須對得上）。
--   - 以 postgres / service_role 層級執行（建立 bucket 與 storage 政策需要
--     storage schema 的寫入權限；一般 authenticated 不行）。
--
-- 冪等性
--   - bucket：insert ... on conflict (id) do nothing → 重跑安全。
--   - 政策：先 drop policy if exists 再 create → 重跑安全（政策內容若曾在
--     後台手改，重跑會覆蓋成本檔版本）。
--
-- 為什麼用 couple_id 當第一層資料夾（路徑即權限）
--   - Storage 的 RLS 只看得到物件列本身（bucket_id、name、owner…），
--     Storage 服務不會替我們 join public.calendar_event_attachments 再回推
--     「這個檔案屬不屬於我」。最可靠、成本最低的判斷依據就是路徑本身。
--   - 路徑格式由 app 固定為：
--         <couple_id>/<event_id>/<uuid>.<ext>
--     第一層 = couple_id → 政策只要比對
--         (storage.foldername(name))[1] = app_my_couple_id()::text
--     就等於「只能碰自己這對的檔案」，是一次字串比較，不必在每次上傳／
--     下載時查 public 表。
--   - 第二層 = event_id：同一事件的檔案集中，事件刪除時可整層列出清理；
--     第三層 = 隨機 uuid：避免檔名碰撞，也不把原始檔名（可能含隱私）外洩。
--   - 兩邊必須一致：中介資料表的 storage_path 也存同一條路徑
--     （src/data/repos/attachments.ts 的 buildStoragePath），政策與資料才不會
--     各說各話。若有人手動改 storage_path 成別的 couple 前綴，DB 的 RLS 不會
--     阻止，但 Storage 的 RLS 會讓那個物件永遠讀不到 → 屬於資料損壞，修法是
--     讓 app 只經 buildStoragePath 產生路徑。
--   - 為什麼不用 storage.objects.owner：owner 是「誰上傳」，而需求是
--     「同一對的兩個人共用」（§4.2.8 日曆共享），owner 導向的政策會讓對方
--     下載不到。owner 欄仍由 Storage 自動寫入，僅供除錯／稽核。
--
-- 對應 PROJECT.md
--   §4.2.8 可見性：日曆兩人共享（Q26），附件跟著事件走
--   §6.10  RLS 政策設計：可見性由資料庫判斷，不由客戶端過濾
--   §6.12  同步與附件（方案 B）：原圖只留本機、雲端存壓縮版、按需下載、
--          刪事件時一併刪雲端
--   §7.2   實體：Attachment（檔案本體在 Storage，中介資料在 0004）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- A. 私有 bucket
-- public = false：檔案不能用公開 URL 直接抓，只能經
-- createSignedUrl（短效，預設 60 秒）或授權的 Storage API 存取（§6.12
-- 「對方打開事件時才下載」與 §6.10「可見性由資料庫判斷」）。
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('calendar-attachments', 'calendar-attachments', false)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- B. storage.objects 政策（4 條：select / insert / update / delete）
-- 條件一律是：
--   bucket_id = 'calendar-attachments'
--   and (storage.foldername(name))[1] = public.app_my_couple_id()::text
--
-- 注意：
--   - storage.objects 的 RLS 由 Supabase 預設啟用，本檔不 enable／alter 它
--     （那張表屬於 supabase_storage_admin，動它容易與平台升級衝突）。
--   - storage.foldername() 回傳 text[]，Postgres 陣列是 1-based，所以 [1] 是
--     第一層資料夾。
--   - app_my_couple_id() 是 security definer（0001），在 Storage 政策內呼叫
--     不會因為 storage 角色看不到 couple_members 而回 null。
--   - update 政策同時要有 using 與 with check：若少了 with check，同 couple
--     成員可以把物件 rename 到別的 couple 的資料夾（等於把檔案搬給別人）。
--   - delete 只需 using：被刪的列不用再驗證新值。
-- -----------------------------------------------------------------------------

-- B1. select — 列出／下載（createSignedUrl 需要 select 權限）
drop policy if exists calendar_attachments_select_own_couple on storage.objects;

create policy calendar_attachments_select_own_couple
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'calendar-attachments'
    and (storage.foldername(name))[1] = public.app_my_couple_id()::text
  );

comment on policy calendar_attachments_select_own_couple on storage.objects is
  '只有自己 couple 資料夾內的附件可讀／可換簽名 URL（§4.2.8、§6.12、§6.10）。';

-- B2. insert — 上傳
drop policy if exists calendar_attachments_insert_own_couple on storage.objects;

create policy calendar_attachments_insert_own_couple
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'calendar-attachments'
    and (storage.foldername(name))[1] = public.app_my_couple_id()::text
  );

comment on policy calendar_attachments_insert_own_couple on storage.objects is
  '只能上傳到自己 couple 的資料夾前綴（§4.2.8、§6.12）；路徑即權限。';

-- B3. update — 覆寫／搬移
-- using 管「原本那一列可不可以改」，with check 管「改完之後還合不合法」，
-- 兩者都要是同一個 couple 的資料夾，才擋得住把物件搬到別的 couple。
drop policy if exists calendar_attachments_update_own_couple on storage.objects;

create policy calendar_attachments_update_own_couple
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'calendar-attachments'
    and (storage.foldername(name))[1] = public.app_my_couple_id()::text
  )
  with check (
    bucket_id = 'calendar-attachments'
    and (storage.foldername(name))[1] = public.app_my_couple_id()::text
  );

comment on policy calendar_attachments_update_own_couple on storage.objects is
  '只能改自己 couple 的物件，且改完仍必須在自己的資料夾（防搬到別人那裡，§6.10）。';

-- B4. delete — 刪除（remove() 需要 delete 權限，另加 select）
drop policy if exists calendar_attachments_delete_own_couple on storage.objects;

create policy calendar_attachments_delete_own_couple
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'calendar-attachments'
    and (storage.foldername(name))[1] = public.app_my_couple_id()::text
  );

comment on policy calendar_attachments_delete_own_couple on storage.objects is
  '只能刪自己 couple 資料夾內的物件（§6.12「刪事件時一併刪雲端」）。';

-- -----------------------------------------------------------------------------
-- 驗證提醒（必須在真實 Supabase 手動做，本檔不會自動跑）
-- 1. 以兩個帳號登入：A 上傳到 <couple_id>/<event_id>/x.jpg → 成功；
--    B（同 couple）對同一路徑 createSignedUrl → 成功（select 政策涵蓋）。
-- 2. B 上傳到 <別的couple_id>/... → 應被 Storage 拒絕（new row violates
--    row-level security policy）。
-- 3. B 把物件 rename 到別的 couple 前綴 → update 的 with check 應拒絕。
-- 4. 未登入（anon）拿不到任何檔案；bucket 為 private，公開 URL 應 400/403。
-- 5. 刪事件前先呼叫 attachments.remove()：Storage 物件與中介資料都要消失；
--    只刪事件列（DB cascade）會留下 Storage 孤兒檔，需要另外清理。
--
-- 仍在真實 Supabase 需確認的點（誠實列出）
-- - storage.buckets 的 insert ... on conflict 在「已存在同名 bucket 但設定不同
--   （例如 public = true）」時不會修正設定；需要時在 Dashboard 手動關掉 public。
-- - Supabase 專案若已存在同名 storage 政策（後台建立），本檔的 drop + create
--   會覆蓋；上線前應確認沒有其他依賴那些政策的程式。
-- - 免費方案閒置 7 天會暫停專案（§10-R20），暫停期間上傳／簽名 URL 都會失敗。
-- -----------------------------------------------------------------------------
