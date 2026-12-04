# 進度看板

> 最後更新：2026-12-04 16:23（Asia/Hong_Kong）
> 快照，不是即時。即時狀態看 Web GUI 的 Team 任務面板與 subagent 清單。

## 1. 里程碑

| 階段 | 狀態 | 證據 |
|---|---|---|
| **M0 骨架＋登入＋配對＋應用鎖** | ✅ 程式碼完成 | 真實 Supabase 實測：註冊、配對 RPC、表權限全部通過 |
| **M1 日曆（含相片附件）** | ✅ 程式碼完成（真機已可用） | 使用者實機試用；109 項單元測試、32 項日曆 RLS、33 項附件 RLS |
| **M2 記帳** | ✅ 程式碼完成（實機待測） | 216 項單元測試、111 項 PGlite 驗證、四張畫面編譯通過 |
| ├ M2.1 schema（0006） | ✅ | `transfer_groups`／`goals`／`fx_rate_snapshots`；真實 Supabase 可讀寫 |
| ├ M2.2 領域邏輯＋repos | ✅ | `summariseMonth`、`walletBalanceMinor`；7 個 repo |
| ├ M2.3 本地記帳 UI | ✅ | 月度頁、摘要、旅行計入開關、共同支出、錢包、交易列表、目標 |
| ├ M2.4 過數／負債／目標 UI | ✅ | 轉帳成對寫入、**整組刪除**、錢包歸檔、目標存入／提出、分類軟刪除 |
| ├ M2.5 旅行帳本 | ✅ | 總覽／詳情／統計／結算／匯率雙模式；建立時自動 seed 錢包與分類 |
| └ M2.6 微調與審計 | ✅ | 交易與旅行支出可編輯／刪除；**修改與刪除寫入 `audit_logs`**；對帳調整分錄未做 |
| M2.7 存錢目標存款（追加） | ✅ | `0007`：`goals.visibility`＋`goal_deposits`；**PGlite 39 項**＋**真實 Supabase 端到端**（共同目標、存款、轉帳、saved_minor）；存款真的從錢包扣錢（轉帳、不計收支） |
| **M3 記帳搬上日曆** | 🟡 進行中 | |
| ├ M3.1 日曆顯示記帳 | ✅ | 每天淨額（我的份額）＋「當日帳目」唯讀區；旅行帳本排除；29 項新測試 |
| ├ M3.2 從日曆快速記帳 | ✅ | 「＋ 記一筆」→ 金額／錢包／分類／備註；日期固定在選取那天 |
| ├ M3.3 導入與備份 | 🟡 匯出完成 | **匯出 CSV 完成**（日期範圍、預覽、系統分享面板）；匯入與 OCR 暫緩（B12／B13） |
| └ M3.4 對帳與審計瀏覽 | ✅ | 錢包對帳→調整分錄（不直接改餘額）；交易「修改紀錄」；`audit_logs` 真實 Supabase 寫入／排序已驗證 |
| **M4 生活** | ✅ 程式碼完成（M4.1／M4.2／M4.3） | 真機待逐項測試；M4.3 的 `0010` 未在真實 Supabase 執行 |
| ├ M4.1 待辦 | ✅ 程式碼完成；**0008 已在真實 Supabase 執行（2026-12-04）**，真機待測 | `0008_life.sql`（`todos`）；兩人共享、可指派（我／對方／不指定，**方案 A 已確認**）、到期日、逾期／今日／本週／之後／未定日期分組、勾選完成、軟刪除、樂觀鎖；**PGlite 50 項**＋**28 項單元測試** |
| ├ M4.2 倒數／紀念日 | ✅ 程式碼完成；**0009 已在真實 Supabase 執行（2026-12-04）**，真機待測 | `0009_life_countdowns.sql`（`countdowns`）；每年重複、2月29日平年以2月28日計、就是今天／還有 N 天／已過 N 天、即將到來／已過分組；**PGlite 43 項**＋**20 項單元測試** |
| └ M4.3 經期／親密 | ✅ 程式碼完成；**0010 未在真實 Supabase 執行**，真機待測 | `0010_life_period_intimacy.sql`（`period_logs`／`intimacy_logs`）；開始日＋備註、週期平均（最近 3 次、21–45 天、預設 28）、預計下次、易孕期估算（明寫不是醫療建議）、親密日期＋心情＋備註；**PGlite 53 項**＋**25 項單元測試** |
| └ M4.4 日曆顯示篩選（追加） | ✅ 程式碼完成；真機待測 | 日曆頂部「全部／我／對方」，依**建立者**過濾月格與當日行程；只改顯示、不改資料（Q26）；無 migration；7 項單元測試 |
| └ M4.5 顯示名稱（追加） | ✅ 程式碼完成；**0011 未在真實 Supabase 執行**，真機待測 | `0011_member_profiles.sql`；設定頁可改自己的名稱（1–20 字）；日曆篩選、待辦指派、共同支出、目標存款、旅行結算改用名字；只有本人可寫、兩人可讀；**PGlite 35 項** |

## 2. 驗證結果（全部我自己重跑，非代理自述）

### 2.1 M4.1 本輪（2026-12-04）

| 檢查 | 指令 | 結果 |
|---|---|---|
| TypeScript 全專案 | `tsc --noEmit` | **exit 0** |
| 單元測試 | `vitest run` | **38 檔 437 項全過**（M3 時 351；M4 新增 86 項） |
| 生活模組遷移（PGlite） | `node scripts/verify-life.mjs` | **50 項全過**（0008 建表、RLS、指派邊界、共享編輯、樂觀鎖、軟刪除） |
| 倒數遷移（PGlite） | `node scripts/verify-countdowns.mjs` | **43 項全過**（0009 建表、RLS、共享編輯、樂觀鎖、軟刪除） |
| 經期／親密遷移（PGlite） | `node scripts/verify-period-intimacy.mjs` | **53 項全過**（0010 兩表、RLS、共享編輯、樂觀鎖、軟刪除） |
| 顯示名稱遷移（PGlite） | `node scripts/verify-profiles.mjs` | **35 項全過**（0011 建表、只有本人可寫、兩人可讀、版本觸發器） |
| Android dev bundle | Metro（`entry.bundle?platform=android`） | HTTP 200，**8,061,973 bytes** |
| **真實 Supabase：`todos` 表** | REST 探測 `/rest/v1/todos`（anon） | **42501 permission denied for table todos** → 表存在（anon 無權限，正常）；若未跑 0008 會是 404／PGRST205 |
| **真實 Supabase：`countdowns` 表** | REST 探測 `/rest/v1/countdowns`（anon） | **42501 permission denied for table countdowns** → 表存在；若未跑 0009 會是 404／PGRST205 |

### 2.2 歷史紀錄（M1 當時的結果；M4.1 本輪沒有重跑）

| 檢查 | 指令 | 結果 |
|---|---|---|
| TypeScript 全專案 | `tsc --noEmit` | **exit 0** |
| 單元測試 | `vitest run` | **9 檔 109 項全過** |
| M0 遷移（PGlite） | `node scripts/verify-migration.mjs` | **22 項全過** |
| 日曆遷移（PGlite） | `node scripts/verify-calendar.mjs` | **32 項全過** |
| 附件遷移（PGlite） | `node scripts/verify-attachments.mjs` | **33 項全過** |
| Android bundle | Metro | HTTP 200，6.09 MB |
| iOS bundle | Metro | HTTP 200，6.09 MB |
| Expo 設定與 plugins | `expo config` | exit 0 |
| **真實 Supabase：0003／0004 兩張表** | REST 探測 | 42501 → 表存在（anon 無權限，正常） |
| **真實 Supabase：建立事件** | REST POST | 201，`version=1` |
| **真實 Supabase：樂觀鎖更新** | REST PATCH `version=eq.1` | 成功，`version 1 → 2` |
| **真實 Supabase：單次取消** | REST POST | 201 |
| **真實 Supabase：附件中介資料** | REST POST | 201 |
| **真實 Supabase：Storage 上傳** | Storage API | 200 |
| **真實 Supabase：簽名 URL 下載** | Storage API | 成功取回內容（App 的按需下載路徑） |
| **真實 Supabase：bucket 是 Private** | public URL 探測 | 400 被拒 ✓ |

另外修好一個環境問題：PGlite 0.6.1 在 **Node 23.10** 初始化時會間歇卡死（只改 CJS 也不夠）。
三支驗證腳本已改成「CJS 入口 ＋ 自行 compile WASM ＋ 明確傳 wasmModule/fsBundle」，
**Node 23 與 Node 24 都實測通過**。

## 3. M1 交付內容

| 模組 | 檔案 | 說明 |
|---|---|---|
| 重複規則 | `src/lib/recurrence.ts` | 四種頻率、間隔 N、一週多天、until／count；20 項測試 |
| Schema | `0003_calendar.sql` | `calendar_events`、`event_exceptions`、8 條 RLS、觸發器、索引 |
| Repo | `src/data/repos/events.ts` | CRUD、樂觀鎖、jsonb 形狀驗證 |
| 月視圖 | `calendar.tsx` | 週一開頭 6×7、今天高亮、事件圓點、上下月、下拉重整 |
| 表單 | `EventForm.tsx` | 標題／備註／起訖／重複／相片 |
| 附件 | `0004_attachments.sql`、`0005_storage.sql`、`src/data/repos/attachments.ts` | 方案 B：本機原圖＋雲端壓縮版＋按需下載 |
| 附件 UI | `src/features/calendar/attachments/**` | 拍照／相簿、壓縮、縮圖、大圖、錯誤分類 |

## 4. 你要做的事（依序）

### ① 在 Supabase SQL Editor 跑三支（各開一個 New query）

1. `supabase/migrations/0003_calendar.sql`
2. `supabase/migrations/0004_attachments.sql`
3. `supabase/migrations/0005_storage.sql` ← **這支只在真實 Supabase 能跑**，從未在任何環境執行過

### ② 確認 Storage bucket 是 private

Supabase → Storage → `calendar-attachments` → 必須是 **Private**。
若它顯示 Public，手動改成 Private（`0005` 的 `on conflict do nothing` 不會修正已存在的設定）。

### ③ 檢查有沒有其他過寬的 storage 政策

SQL Editor：

```sql
select policyname, cmd, qual from pg_policies where schemaname = 'storage';
```

Storage 的政策是 OR 關係，若專案裡有別的寬鬆政策，我們寫的限制會被放大。

### ④ 重啟 app（Expo Go 重新載入）

### ⑤ 手機上測這五項

| # | 測什麼 | 預期 |
|---|---|---|
| 1 | 建立單一事件 | 出現在月視圖與當日列表 |
| 2 | 建立重複事件（每週三） | 之後每週三都出現 |
| 3 | 點某一次 →「只刪這一天」 | 只有那天消失，其他週三還在 |
| 4 | 加一張相片 → 儲存 | 事件列出現 📷 1 |
| 5 | 另一部手機打開同一事件 | 看得到相片（按需下載） |

## 5. 未驗證 / 已知缺口（不隱藏）

| 項目 | 說明 |
|---|---|
| **0003／0004／0005 未在真實 Supabase 跑過** | PGlite 驗的是 SQL 與 RLS 邏輯，不是 Supabase 環境 |
| **Storage RLS 從未執行過** | PGlite 沒有 storage schema；`auth.uid()` 在 Storage 政策內的實際行為未實測 |
| 相片上傳在真機 | `storage.upload` 收 ArrayBuffer 在 RN 的支援未實測；失敗可改傳 Uint8Array |
| 相機／相簿權限 | 已加 `app.json` plugin 與中文權限文案，Expo Go 內可行，dev build 需重新打包 |
| 附件 RLS 只看 `couple_id` | 沒檢查 `event_id` 是否屬同一 couple（FK 只保證事件存在）；靠 app 流程保證 |
| 上傳上限 | 程式硬上限 2 MB，壓縮目標 300 KB；超過 2 MB 歸類「檔案太大」 |
| 重複事件跨多天 | 不支援（每次發生只佔一天），需改資料模型 |
| 編輯衝突 UX | 只顯示中文提示，沒有「覆蓋／保留對方」二選一 |
| 免費專案 7 天暫停 | 已決定先接受手動 Restore（R20） |
| 真機 UI | 鍵盤遮擋、Modal 捲動、下拉重整手感都未實測 |
| **真實 Supabase 的 RLS 越權未實測** | 0008／0009 已執行；三支都只經 PGlite 驗證邏輯，尚未用真實帳號做越權測試（同 S10） |
| **0010／0011 未在真實 Supabase 跑過** | 真機測試前要先跑 `0010_life_period_intimacy.sql` 與 `0011_member_profiles.sql` |
| **待辦沒有本地通知** | §6.4 提到待辦提醒；M4.1 只做清單，未接 `expo-notifications` |
| **待辦「可自定義外觀」延後** | §4.3 原需求有；M4.1 未做，也未排程 |
| **已完成待辦不會自動清除** | 只能收合；清單會隨月份累積（軟刪除仍可追回） |
| **經期預測不是醫療模型** | 固定公式（最近 3 次平均、21–45 天）；不規則週期會不準，介面已寫免責 |
| **經期不記結束日與流量** | §4.3 只要求「記錄日期」 |
| **經期／親密沒有提醒** | 不會響，只能自己開 app 看 |
| **倒數沒有提醒** | 到期／紀念日不會響；M4.2 只做清單 |
| **每年重複不能設結束或次數** | 要停就刪除或改成不重複（0009 G3） |

## 6. 待辦（B 系列）

B1 截圖防護｜B2 解除配對｜B4 多語｜B5 上架｜B6 匯率失效補償｜B7（已取消）｜
B8 Realtime 即時同步｜B9 文件附件｜B10 日曆↔記帳連結

## 7. M4.1 待辦：交付內容與你要做的事

### 7.1 交付內容（檔案）

| 層 | 檔案 | 說明 |
|---|---|---|
| Schema | `supabase/migrations/0008_life.sql` | `todos` 表、4 條 RLS、`app_is_my_couple_member()`、版本觸發器、兩個部分索引 |
| Repo | `src/data/repos/todos.ts`、`src/data/repos/types.ts` | `list`／`create`／`update`／`setDone`／`remove`；軟刪除＋樂觀鎖 |
| 成員 | `src/data/repos/couple.ts` | 新增 `listCoupleMemberIds()`（只讀，用來把 id 對回「我／對方」） |
| 純邏輯 | `src/features/life/todoGrouping.ts`、`validation.ts`、`errors.ts` | 分組（逾期／今日／本週／之後／未定日期／已完成）、到期標籤、驗證；28 項測試 |
| UI | `src/features/life/useTodos.ts`、`components/TodoRow.tsx`、`components/TodoForm.tsx` | 載入／寫入、列表列、新增／編輯抽屜 |
| 畫面 | `src/app/(app)/(tabs)/life.tsx` | 生活分頁從「M4 才實作」改成真正的待辦清單 |
| 共用 UI | `src/ui/components/SheetModal.tsx` | 由 `features/ledger/local/components` 下沉；舊路徑改成 re-export（行為只有一份） |
| 驗證 | `scripts/verify-life.mjs` | PGlite 50 項；`npm run verify:life` |

### 7.2 你要做的事（依序）

1. **Supabase SQL Editor** 跑 `supabase/migrations/0008_life.sql`（各開一個 New query；這支不是 idempotent，重跑會報 already exists）。**✅ 已於 2026-12-04 完成**
2. 重啟 app（Expo Go 重新載入）。
3. 手機上測這六項：

| # | 測什麼 | 預期 |
|---|---|---|
| 1 | 新增一筆有到期日的待辦 | 出現在「今日」或「本週」分組 |
| 2 | 勾選完成 | 移到「已完成」（收起狀態顯示 N 項） |
| 3 | 指派給對方 | 該列出現「對方」小標籤；對方手機看得到同一筆 |
| 4 | 對方在另一部機勾選 | 你這部下拉／重進分頁後同步 |
| 5 | 到期日設昨天 | 歸入「逾期」且日期標籤紅色 |
| 6 | 刪除一筆 | 從清單消失（資料軟刪除，不會立刻永久消失） |

### 7.3 建議的下一步

- **M4 生活模組已完成**：下一項是 **APK（M6）**，讓她不用 Expo Go。
- 匯入維持暫緩（B12），有真實樣本才開始；OCR（B13）等 APK／dev build。
- 本地提醒（待辦到期、倒數、經期）仍未做，列為日後加強項。

## 8. M4.2 倒數：交付內容與你要做的事

### 8.1 交付內容（檔案）

| 層 | 檔案 | 說明 |
|---|---|---|
| Schema | `supabase/migrations/0009_life_countdowns.sql` | `countdowns` 表、4 條 RLS、版本觸發器、部分索引 |
| Repo | `src/data/repos/countdowns.ts`、`src/data/repos/types.ts` | `list`／`create`／`update`／`remove`；軟刪除＋樂觀鎖 |
| 純邏輯 | `src/features/life/countdownMath.ts`、`countdownValidation.ts` | 每年重複、跨年、2月29日、就是今天／還有 N 天／已過 N 天、分組；20 項測試 |
| UI | `src/features/life/useCountdowns.ts`、`components/CountdownRow.tsx`、`components/CountdownForm.tsx` | 載入／寫入、列表列、新增／編輯抽屜（含每年重複開關） |
| 畫面 | `src/app/(app)/(tabs)/life.tsx` | 生活分頁加入「倒數」區塊（與待辦各自載入、各自錯誤） |
| 驗證 | `scripts/verify-countdowns.mjs` | PGlite 43 項；`npm run verify:countdowns` |

### 8.2 你要做的事（依序）

1. **Supabase SQL Editor** 跑 `supabase/migrations/0009_life_countdowns.sql`（不是 idempotent，重跑會報 already exists）。**✅ 已於 2026-12-04 完成**（REST 探測 42501）
2. 重啟 app（Expo Go 重新載入）。
3. 手機上測這五項：

| # | 測什麼 | 預期 |
|---|---|---|
| 1 | 新增「日本旅行」，日期設明天 | 在「即將到來」顯示「還有 1 天」 |
| 2 | 新增「交往紀念日」，日期設今年已過的月日、開每年重複 | 顯示「每年 X月X日」＋下一次的年份與天數 |
| 3 | 目標日設今天 | 顯示「就是今天」 |
| 4 | 目標日設去年（不重複） | 在「已過」顯示「已過 N 天」 |
| 5 | 對方在另一部機新增／修改 | 你這部下拉／重進分頁後同步 |

## 9. M4.3 經期＋親密：交付內容與你要做的事

### 9.1 交付內容（檔案）

| 層 | 檔案 | 說明 |
|---|---|---|
| Schema | `supabase/migrations/0010_life_period_intimacy.sql` | `period_logs`／`intimacy_logs`、8 條 RLS、兩個版本觸發器、兩個部分索引 |
| Repo | `src/data/repos/periods.ts`、`src/data/repos/intimacy.ts`、`types.ts` | 兩套 CRUD；軟刪除＋樂觀鎖 |
| 純邏輯 | `src/features/life/periodMath.ts`、`privateLogValidation.ts` | 週期平均（最近 3 次、21–45 天、預設 28）、預計下次、易孕期估算、驗證；25 項測試 |
| UI | `src/features/life/usePrivateLogs.ts`、`components/PeriodSummaryCard.tsx`、`PeriodForm.tsx`、`PeriodLogRow.tsx`、`IntimacyForm.tsx`、`IntimacyLogRow.tsx` | 摘要卡（含免責）、兩個表單、兩種列 |
| 畫面 | `src/app/(app)/(tabs)/life.tsx` | 生活分頁加入「經期」「親密」兩個區塊（各自載入／錯誤） |
| 驗證 | `scripts/verify-period-intimacy.mjs` | PGlite 53 項；`npm run verify:period-intimacy` |

### 9.2 你要做的事（依序）

1. **Supabase SQL Editor** 跑 `supabase/migrations/0010_life_period_intimacy.sql`（不是 idempotent，重跑會報 already exists）。
2. 重啟 app（Expo Go 重新載入）。
3. 手機上測這六項：

| # | 測什麼 | 預期 |
|---|---|---|
| 1 | 記錄經期：開始日設今天 | 摘要卡顯示「目前週期 第 1 天」、預計下次 28 天後、易孕期區間 |
| 2 | 再記一筆上一次（相隔 30 天） | 週期長度改成「最近 1 次平均 30 天」 |
| 3 | 編輯或刪除經期記錄 | 摘要即時更新 |
| 4 | 新增親密記錄＋心情 | 列表顯示日期、心情標籤與備註 |
| 5 | 編輯／刪除親密記錄 | 列表更新 |
| 6 | 對方手機開啟生活分頁 | 看得到同一批經期／親密記錄；下拉可同步 |
| 7 | 看經期摘要卡底部 | 免責文字固定顯示「不是醫療建議、不能當避孕或健康判斷依據」 |

## 10. M4.5 顯示名稱：交付內容與你要做的事

### 10.1 交付內容（檔案）

| 層 | 檔案 | 說明 |
|---|---|---|
| Schema | `supabase/migrations/0011_member_profiles.sql` | `member_profiles`、3 條 RLS（只有本人可寫、兩人可讀）、版本觸發器 |
| Repo | `src/data/repos/profiles.ts`、`types.ts` | `list()`、`saveMyName()`（upsert） |
| 純邏輯 | `src/lib/people.ts` | trim、1–20 字驗證、未設定 fallback；5 項測試 |
| 共用 hook | `src/ui/hooks/usePeopleNames.ts` | 跨 feature 讀取「我／對方」名稱；失敗退回「我／對方」 |
| 設定頁 | `src/app/(app)/(tabs)/settings.tsx` | 「個人資料」：輸入／儲存我的名稱、顯示另一半名稱 |
| 套用位置 | 日曆篩選晶片、待辦指派標籤與表單、共同支出、目標存款建立者、旅行結算 | 未設定時退回「我／對方」 |
| 驗證 | `scripts/verify-profiles.mjs` | PGlite 35 項；`npm run verify:profiles` |

### 10.2 你要做的事（依序）

1. **Supabase SQL Editor** 跑 `supabase/migrations/0011_member_profiles.sql`（不是 idempotent）。
2. 重啟 app（Expo Go 重新載入）。
3. 手機上測：

| # | 測什麼 | 預期 |
|---|---|---|
| 1 | 設定 → 個人資料 → 輸入名稱 → 儲存 | 顯示「名稱已儲存」 |
| 2 | 日曆頂部晶片 | 由「我」變成你的名字 |
| 3 | 生活 → 待辦 → 新增／編輯 | 指派晶片顯示你的名字（對方未設定時仍顯示「對方」） |
| 4 | 本地 → 共同支出 | 標籤由「我付的」變成「名字付的」 |
| 5 | 旅行 → 結算 | 「我付了／對方付了」變成名字 |
| 6 | 對方在自己手機設定名稱 | 你這邊下拉／重進分頁後看到對方的名字 |
| 7 | 清空名稱再儲存 | 顯示「名稱不可空白」，不會儲存 |
