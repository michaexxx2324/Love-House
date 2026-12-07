# LoveHouse

> 只給兩個人用的私人「共同生活 OS」：把日曆、記帳、待辦、倒數、經期／親密記錄收在同一個 app，
> 取代散落在多個 app、備忘錄與相簿裡的資料。

**狀態（2026-12）：M0–M4 程式碼完成，M5（匯入／OCR）與 M6（APK／TestFlight）未開始。**
需求、決策與資料模型以 [`PROJECT.md`](./PROJECT.md) 為唯一來源；本 README 只說明「這個 app 在做什麼」與「怎樣跑起來」。

---

## 這個 app 在做什麼

這是一個**只有兩個人會用**的 app（配對上限 2 人）。它不是通用工具，而是你們兩人每天會開一次的私人助理。

底部五個分頁：

| 分頁 | 做什麼 |
|---|---|
| **本地** | 我的月度記帳：錢包、分類、交易、轉帳、存錢目標(通用)、對帳與修改紀錄、匯出 CSV。**這是我的私人帳本**，另一半看不到。 |
| **旅行** | 每次旅行一本共用帳本：多幣別支出、每人分攤、誰欠誰結算、旅行統計。 |
| **日曆** | 兩人共用的月曆：行程、重複規則、相片附件；每日顯示當天記帳淨額，也可以直接記一筆。頂部可切換「全部／我／對方」的顯示篩選。 |
| **生活** | 兩人共享的日常：待辦（可指派、到期日、今日／本週分組）、倒數／紀念日（可每年重複）、經期記錄（週期估算）、親密記錄（心情／備註）。 |
| **設定** | 帳號、我的名稱、邀請碼、應用鎖（生物辨識＋PIN）、登出。 |

### 核心設計

- **兩個人的資料邊界**：個人帳本只有本人看得到；「算兩人」的交易、旅行帳本、日曆、生活記錄兩人共享。
  可見性由 **資料庫 RLS** 執行，不是靠前端隱藏畫面。
- **一份記錄，不是兩份**：共同支出只存一筆，兩邊各自按分攤計算；修改／刪除會寫審計紀錄。
- **同步**：寫入直接進 Supabase，帶 `version` 樂觀鎖（兩人同時改同一筆會提示衝突，不靜默覆蓋）；回到畫面或下拉重新整理時拉最新資料，不做常駐長連線。
- **隱私**：登入 + 應用鎖（生物辨識／PIN、切背景遮蓋）；截圖防護未做（未知風險，見 PROJECT §6.7）。

---

## 功能一覽

| 模組 | 已做（✅） | 未做（⬜） |
|---|---|---|
| **M0 基礎** | 登入（email＋密碼）、邀請碼配對（上限 2 人）、應用鎖、RLS 骨架 | 忘記密碼自助流程 |
| **M1 日曆** | 月視圖、點兩下／長按新增、重複（日／週／月／年）、相片附件（本機原圖＋雲端壓縮＋按需下載） | 事件與記帳的深度連結（B10） |
| **M2／M3 記帳** | 個人帳本、錢包、分類、交易、轉帳（成對、不計收支）、旅行帳本與結算、存錢目標與存款、對帳調整分錄、審計瀏覽、CSV 匯出 | 即時匯率 API、Excel／CSV／ICS 匯入（B12）、OCR（B13）、完整備份還原 |
| **M4 生活** | 待辦（共享／指派／到期日／分組／軟刪除）、倒數（每年重複、2/29 處理）、經期（週期平均、下次與易孕期估算，附免責）、親密記錄（心情／備註） | 本地提醒通知 |
| **附加** | 日曆依建立者篩選（全部／我／對方）、自訂顯示名稱（全 app 使用） | 頭像、獨立個人資料頁 |
| **M5／M6** | — | 匯入、本機 OCR、APK（Android）、TestFlight（iOS） |

> 詳細需求、邊界條件與決策見 [`PROJECT.md`](./PROJECT.md)；進度與驗證證據見 [`PROGRESS.md`](./PROGRESS.md)。

---

## 技術架構

| 層 | 選擇 |
|---|---|
| App | **Expo SDK 58**＋**React Native 0.88**＋**TypeScript（strict）** |
| 路由 | **expo-router**（五個分頁） |
| 後端 | **Supabase**（PostgreSQL＋RLS＋Storage） |
| 認證 | Supabase Auth（email＋密碼）＋情侶邀請碼 |
| 測試 | **Vitest** 單元測試＋**PGlite**（Postgres WASM）驗證 migration 與 RLS |
| 交付 | 開發期 Expo Go；出貨用 APK／TestFlight（未開始） |

**目前沒有**本機 SQLite／離線快取、即時匯率 API、推播或本地通知；讀寫都經 Supabase，需要網絡。
`.env` 只放 Supabase URL 與 **anon** key（會打包進客戶端，權限由 RLS 決定）；**service_role key 絕對不可放入 app**。

---

## 專案結構

```
src/
  app/                      # expo-router 路由
    (auth)/                 # 登入、配對
    (app)/(tabs)/           # local、trip、calendar、life、settings
    (app)/trip/[tripId].tsx # 旅行詳情＋記帳
  features/                 # 功能模組（不得互相 import）
    auth/ lock/ calendar/ ledger/ life/ settings/
  data/
    repos/                  # 每個實體一個 repository（唯一資料存取點）
    sync/                   # 樂觀鎖版本邏輯
  lib/                      # 純函式：金額、幣別、分攤、報表、重複規則、日期
  ui/                       # 設計 token、共用元件、跨 feature hooks
supabase/
  migrations/               # 建表＋RLS（0001–0011）
scripts/                    # PGlite 驗證腳本
```

---

## 環境需求

- **Node.js 22.13+ 或 24.3+**（Metro 0.88.1／Expo 58.1.1 的 `engines` 要求；Node 23、25 不在支援範圍，會有 `EBADENGINE` 警告但通常可跑）。
- **npm**。
- 手機安裝 **Expo Go**（開發期）；iOS 實體機有一個額外限制，見「啟動」。

---

## 安裝與設定

```bash
npm install
copy .env.example .env
```

編輯 `.env`：

| 變數 | 值 |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase Project URL（`https://xxxx.supabase.co`） |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Supabase `anon` public key |

### 建立資料庫（真實 Supabase）

到 Supabase → **SQL Editor**，按順序執行 `supabase/migrations/` 的 migration：

| # | 檔案 | 內容 |
|---|---|---|
| 0001 | `0001_init.sql` | 核心表＋RLS＋函式 |
| 0002 | `0002_grants.sql` | 補 `authenticated` 表權限 |
| 0003 | `0003_calendar.sql` | 日曆事件、重複、單次取消 |
| 0004 | `0004_attachments.sql` | 相片附件中介資料 |
| 0005 | `0005_storage.sql` | Storage bucket 與政策（**只在真實 Supabase 能跑**） |
| 0006 | `0006_money.sql` | 記帳：錢包、分類、交易、轉帳、目標 |
| 0007 | `0007_goal_deposits.sql` | 目標存款紀錄 |
| 0008 | `0008_life.sql` | 待辦 `todos` |
| 0009 | `0009_life_countdowns.sql` | 倒數 `countdowns` |
| 0010 | `0010_life_period_intimacy.sql` | 經期／親密 |
| 0011 | `0011_member_profiles.sql` | 顯示名稱 |

- **按順序、每支只跑一次**；這些 migration **不是 idempotent**，重跑會報 `already exists`。
- 已在使用的資料庫只需跑未執行過的那幾支。
- 0005 建立 private bucket `calendar-attachments`；跑完請確認 bucket 是 **Private**。

---

## 啟動

```bash
npx expo start            # 同一個 Wi-Fi：掃 terminal QR
npx expo start --tunnel   # 不同網絡：經 Expo tunnel（需要登入 Expo）
```

- 手機用 Expo Go 掃 QR，或 iPhone 用相機掃 → 在 Expo Go 開啟。
- **iOS 實體機限制**：Expo CLI 與 Expo Go **必須登入同一個 Expo 帳號**，否則會顯示
  「You're signed in to Expo CLI as … but not signed in to Expo Go」。Android 不受此限。
- 改 `.env` 後要重新啟動 Metro。

### 首次使用

1. 註冊帳號（email＋密碼）。
2. 一方「建立配對」取得 6 碼邀請碼；另一方「加入配對」輸入。
3. 兩部機各自設定應用鎖 PIN。
4. 在「設定 → 個人資料」輸入自己的名稱（可選；會用在日曆與記帳的「我／對方」位置）。

---

## 驗證與測試

```bash
npm run typecheck   # tsc --noEmit
npm run test        # vitest run（38 檔 437 項）
```

PGlite 驗證（不需 Supabase，驗的是 SQL 與 RLS 邏輯）：

| 指令 | 驗證內容 |
|---|---|
| `npm run verify:migration` | 0001 核心表與 RLS |
| `npm run verify:calendar` | 0003 日曆 |
| `npm run verify:attachments` | 0004 附件 |
| `npm run verify:money` | 0006 記帳 |
| `npm run verify:life` | 0008 待辦（50 項） |
| `npm run verify:countdowns` | 0009 倒數（43 項） |
| `npm run verify:period-intimacy` | 0010 經期／親密（53 項） |
| `npm run verify:profiles` | 0011 顯示名稱（35 項） |

> PGlite 不是 Supabase：它驗證的是 SQL 與政策邏輯，**不等於**已在真實 Supabase 上驗證。
> 真機 RLS 越權測試（S10）仍未做。

---

## 已知限制

- **沒有離線層**：所有資料經 Supabase；沒有網絡時看不了、也寫不進（本機 SQLite 未實作）。
- **沒有提醒通知**：待辦到期、倒數、經期都不會響。
- **匯入未做**（B12）、**OCR 未做**（B13）；CSV 匯出已做，但沒有完整備份／還原流程。
- **即時匯率未接**：旅行以固定／手動匯率為主。
- **交付未開始**：APK 與 TestFlight 未建立；本版不上架。
- 截圖防護、解除配對、多語介面都列在待辦（PROJECT §12）。
- 真機 UI 只部分實測；iOS／Android 兩個平台行為可能有差異。

---

## 文件

- [`PROJECT.md`](./PROJECT.md) — 需求、決策、資料模型、里程碑、風險、待辦（**唯一來源**）。
- [`PROGRESS.md`](./PROGRESS.md) — 進度快照、驗證結果、每個 milestone 的交付與測試清單。
- [`NEXT-STEPS.md`](./NEXT-STEPS.md) — 下一步與待你決定的事。
- [`docs/SETUP-supabase.md`](./docs/SETUP-supabase.md) — Supabase 詳細設定與排錯。
- [`docs/adr/0001-foundation.md`](./docs/adr/0001-foundation.md) — 早期基礎決策記錄。

本專案為私人用途，未提供授權或公開發布。
