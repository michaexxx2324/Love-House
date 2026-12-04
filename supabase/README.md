# supabase/

LoveHouse 的 Supabase 後端資產。M0 只有資料庫遷移，尚未有 Edge Functions。

## 檔案

| 路徑 | 內容 |
|---|---|
| `migrations/0001_init.sql` | M0：身分／配對／記帳 schema + RLS + 觸發器 + 索引。日曆／生活表排在 `0002`（尚未建立）。 |

## 如何套用

### 方式 A：Supabase SQL Editor（最簡單）

1. 在 Supabase 建立專案（PostgreSQL 15+）。
2. 打開 SQL Editor，把 `migrations/0001_init.sql` 全文貼上執行。
3. 若出現 `already exists` 以外的錯誤，先修正再重跑；**不要**在有真實資料後直接重跑整份檔。

### 方式 B：Supabase CLI

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

## 環境前提

這份 migration 假設 Supabase 已提供：

- `auth` schema 與 `auth.uid()` —— 本專案**不定義**它。
- `anon` / `authenticated` 角色。
- `public` schema 與 `pgcrypto` 擴充。
- migration 以 `postgres` 角色執行（security definer 函式需要能繞過 RLS 寫 `couples` / `couple_members`）。

## 驗證狀態（重要）

| 項目 | 狀態 |
|---|---|
| 本檔可在 PostgreSQL 引擎執行（語法、DDL、函式、政策、觸發器） | **已在地端 PGlite（0.6.1，PostgreSQL 19 相容引擎）完整執行通過** |
| RLS 行為（A 看不到 B 的 personal 帳本／交易；shared 交易兩人都看得到；第三人加入回 `COUPLE_FULL`；一致性觸發器會 raise） | **已在地端 PGlite 以模擬 `auth.uid()` 驗證通過**（見下方「驗證範圍」） |
| 在真實 Supabase 專案執行 | **尚未執行** —— 專案建立後必須先跑一次並驗證 |
| 在 PostgreSQL 15 執行 | **尚未在 PG15 實跑**；語法皆為 PG15 支援範圍 |
| PostgREST / supabase-js 的實際 RPC 行為 | **未驗證** |
| `anon` 角色的預設授權細節 | **未驗證**（Supabase 可能仍讓 anon 有 EXECUTE；函式內部會回 null／raise，不洩漏資料） |

### 驗證範圍（地端 PGlite）

- `app_create_couple()`：回 6 碼大寫英數；重複呼叫 raise `ALREADY_PAIRED`。
- `app_join_couple()`：小寫碼也可加入；第三個人 raise `COUPLE_FULL`；錯誤碼 raise `CODE_NOT_FOUND`。
- 帳本／交易 RLS：B 看不到 A 的 personal 帳本與 self 交易；B 看得到 `visibility_scope = couple` 的 shared 交易與 trip 帳本交易。
- B 不可把交易寫入 A 的 personal 帳本（RLS 擋下）；B 不可更新 A 的 personal 帳本。
- 一致性觸發器：personal + self 標 couple、personal + shared 標 personal、trip 標 personal 皆 raise。
- `trips` 只能掛 `kind = trip` 的 ledger。
- 更新 `ledgers` / `transactions` → `version + 1`。
- `audit_logs`：同 couple 可讀、只可 insert、不可 update、不可冒用 actor。

### 未驗證 / 待確認

- 真實 Supabase 的 `auth.uid()`、JWT claims 與 PostgREST 行為。
- migration 以 Supabase `postgres` 角色執行時，security definer 是否如預期繞過 RLS（理論上 table owner 會繞過，但未實測）。
- `before` / `after` / `at` 欄位經 PostgREST 查詢時的行為（欄名已加引號保留小寫）。
- 併發加入配對時 `FOR UPDATE` 鎖的實際效果（有設計防護，未做併發測試）。
- 客戶端併發更新同一列的樂觀鎖衝突流程（version 遞增已實作，衝突處理在 `src/data/sync/`，M1 才接）。

## App 會呼叫的 RPC

| RPC | 回傳 | 錯誤訊息（raise exception 字串） |
|---|---|---|
| `app_my_couple_id()` | `uuid` 或 `null` | — |
| `app_is_couple_member(p_couple uuid)` | `boolean` | — |
| `app_can_see_ledger(p_ledger uuid)` | `boolean` | — |
| `app_create_couple()` | 6 碼邀請碼 `text` | `NOT_AUTHENTICATED`、`ALREADY_PAIRED`、`INVITE_CODE_GENERATION_FAILED` |
| `app_join_couple(p_code text)` | `uuid`（couple id） | `NOT_AUTHENTICATED`、`CODE_REQUIRED`、`ALREADY_PAIRED`、`CODE_NOT_FOUND`、`COUPLE_FULL` |

觸發器 raise 的訊息（客戶端可據此顯示錯誤）：`TRIP_LEDGER_REQUIRES_COUPLE_VISIBILITY`、`SELF_TRANSACTION_REQUIRES_PERSONAL_VISIBILITY`、`SHARED_TRANSACTION_REQUIRES_COUPLE_VISIBILITY`、`TRIP_REQUIRES_TRIP_LEDGER`、`LEDGER_NOT_FOUND`。

## 後續

- `0002`：calendar / life 相關表（`CalendarEvent`、`EventException`、`TodoItem`、`Countdown`、`PeriodLog`、`IntimacyLog`）。
- 之後：`TransferGroup`、`Goal`、`AuditLog` 自動寫入觸發器、`Attachment`（Storage）、`FxRateSnapshot`、`OcrJob`。
- 正式上線前建議用 `supabase db lint`（Supabase CLI）與真實兩個帳號做一次 RLS 手動驗證。
