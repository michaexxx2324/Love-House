# LoveHouse

> 只給兩個人用的「共同生活作業系統」：日曆、記帳、日常記錄集中在同一個 app，取代散落在多個 app、備忘錄與相簿裡的資料（PROJECT.md §1）。

**目前狀態：M0 進行中（截至 2026-12-03）。** 現在只有骨架，尚未可日常使用；M0 的完成定義見 PROJECT.md §9。以下狀態為撰寫時的快照，之後的進度以目錄內容為準。

**本文件只講「怎麼把專案跑起來」。需求、資料模型、決策與里程碑一律以 [`PROJECT.md`](./PROJECT.md) 為準；若本文件與 PROJECT.md 不一致，以 PROJECT.md 為準**（PROJECT.md §0、§14）。單一決策的完整理由見 [`docs/adr/0001-foundation.md`](./docs/adr/0001-foundation.md)。

## 目前狀態

已存在於 `src/`：

| 目錄 | 內容 |
|---|---|
| `src/lib` | 金額、幣別小數位、分攤計算的純函式（含單元測試） |
| `src/ui` | 設計 token（顏色、間距、字級）與共用元件 |
| `src/data` | Supabase client、領域型別、樂觀鎖版本邏輯（repository 目前只有介面，尚無實作） |
| `src/features/auth` | `AuthProvider`（登入／配對的狀態機） |

M0 進行中（截至撰寫時尚未完成）：`src/app` 路由與應用鎖、`supabase/migrations/0001_init.sql`（建表與 RLS 政策在同一個 migration，PROJECT.md §8 架構紀律 8）。

M0 範圍之外（依 PROJECT.md §9 的里程碑）：日曆（M1）、記帳（M2／M3）、生活（M4）、導入／OCR／備份（M5）。

## 環境需求

- **Node.js 22.13+ 或 24.3+**。這是 Metro 0.88.1 與 Expo 58.1.1 的 `engines` 要求（`^22.13.0 || ^24.3.0 || >=26.0.0`）；Node 23、25 不在支援範圍。
- **npm**（本機為 10.9.2）。
- 開發期手機需安裝 **Expo Go**，用 QR 掃描開啟（PROJECT.md §6.6）。日後若要跑本機 OCR 等原生模組，需改用 development build（PROJECT.md §4.4.3）。

### 關於 Node 23.10 的 EBADENGINE 警告

本機目前是 **Node 23.10.0**，不在上述支援範圍內，執行 `npm install` 會印出 `EBADENGINE` 警告。**這是警告，不是安裝錯誤**，專案仍可執行；要消除警告請改用 Node 22.13+ 或 24.3+。

> 2026-12-03 以 Node 23.10.0 實測：`npm run typecheck` 與 `npm run test` 皆可正常結束。

## 安裝

```bash
npm install
```

若出現 EBADENGINE 警告，處理方式見上一節。

## 設定

```bash
copy .env.example .env
```

然後編輯 `.env`，填入兩個值：

| 變數 | 內容 |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase 專案的 Project URL（`https://xxxx.supabase.co`） |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Supabase 專案的 `anon` public key |

- 這兩個值會被打包進客戶端，屬公開資訊；真正的權限由 RLS 決定。
- **不要**放 `service_role` key，也不要放任何第三方 API 金鑰（`.env.example` 註解、PROJECT.md §5-N10）。
- 未填 `.env` 也能啟動，但 Supabase 相關功能不可用；`src/data/supabase.ts` 會用佔位值建立 client，避免 app 直接崩潰。

## 啟動

```bash
npx expo start
```

- 手機開啟 Expo Go 掃描終端機的 QR code（Android／iOS 皆可；開發期交付方式見 PROJECT.md §6.6）。
- 修改 `.env` 後要**重新啟動** Metro，`EXPO_PUBLIC_*` 才會重新讀取。

## 首次設定 Supabase

M0 的資料庫需要一個 Supabase 專案：

1. 在 [supabase.com](https://supabase.com) 建立新專案（免費方案即可；PROJECT.md §6.3 提到免費額度有限）。
2. 專案建立後，到 **SQL Editor** 執行 `supabase/migrations/0001_init.sql`。這個 migration 同時包含建表與 RLS 政策，兩者不得分開（PROJECT.md §8 架構紀律 8、§10-R17）。
3. 到 **Project Settings → API** 複製 Project URL 與 `anon` public key，填入 `.env`（見上一節）。
4. 重新執行 `npx expo start`。

> **狀態：未驗證。** `supabase/migrations/0001_init.sql` 屬 M0 進行中項目，檔案尚未存在時請先略過。即使在 PGlite 之類本機環境通過 SQL 語法驗證，也**不等於在真實 Supabase 上驗證過**；RLS 行為與 S10（她的帳號查不到我的私人資料）必須在真實 Supabase 專案上實測（PROJECT.md §2.4、§6.10、§9-M0、§10-R17）。

## 目錄結構

以下是 PROJECT.md §8 的**目標結構**。括號內是該目錄預計出現的階段；M0 進行中，不代表目前已全部存在。

```
src/app/                  # expo-router 路由（M0 進行中）
  (auth)/                 # 登入、配對
  (app)/(tabs)/           # 五個分頁：local、trip、calendar、life、settings
  (app)/trip/[tripId]/    # 旅行詳情＋記帳（M3）
src/features/             # 功能模組，模組之間不得互相 import（PROJECT.md §8）
  auth/                   # 登入、邀請碼配對（AuthProvider 已存在）
  lock/                   # 應用鎖：生物辨識、PIN、切背景遮蓋（M0 進行中）
  calendar/               # M1
  ledger/                 # 個人／旅行／共享記帳、匯率（M2／M3）
  life/                   # M4
  import/                 # Excel／CSV／ICS／OCR（M5）
  settings/
src/data/
  db/                     # SQLite schema、migration（M1 起；只存自己可見的資料，§6.9）
  repos/                  # 每個實體一個 repository（目前只有型別介面）
  sync/                   # 同步、樂觀鎖、衝突處理（目前只有版本邏輯）
  remote/                 # Supabase client、Edge Function 呼叫（目前 client 在 src/data/supabase.ts）
src/lib/                  # 純函式：金額、幣別、分攤、報表（已存在，必測，§8）
src/ui/                   # tokens（顏色、間距、字級）與共用元件（已存在）
supabase/
  migrations/             # 建表＋RLS 政策，同一個 migration（M0 進行中）
  functions/              # Edge Functions（匯率代理等，M3 起）
```

## 常用指令

| 指令 | 作用 |
|---|---|
| `npx expo start` | 啟動開發伺服器（Expo Go 掃 QR） |
| `npm run typecheck` | `tsc --noEmit`，型別檢查 |
| `npm run test` | `vitest run`，執行單元測試 |
| `npm run test:watch` | vitest watch 模式 |
| `npm run verify:migration` | 用 PGlite 執行 `supabase/migrations/0001_init.sql` 並驗證 RLS 關鍵行為（需該檔存在；PGlite 不等於真實 Supabase） |
| `npm run verify:life` | 用 PGlite 驗證 M4.1 的 `0008_life.sql`：`todos` 建表、RLS、指派邊界、樂觀鎖（50 項） |
| `npm run verify:countdowns` | 用 PGlite 驗證 M4.2 的 `0009_life_countdowns.sql`：`countdowns` 建表、RLS、共享編輯、樂觀鎖（43 項） |
| `npm run verify:period-intimacy` | 用 PGlite 驗證 M4.3 的 `0010_life_period_intimacy.sql`：`period_logs`／`intimacy_logs` 建表、RLS、樂觀鎖（53 項） |
| `npm run verify:profiles` | 用 PGlite 驗證 `0011_member_profiles.sql`：顯示名稱建表、只有本人可寫、兩人可讀（35 項） |
| `npm run android` | `expo start --android` |
| `npm run ios` | `expo start --ios` |

測試範圍目前是 `src/**/*.test.ts` 的純邏輯（金額、幣別、分攤），尚無元件或整合測試；PROJECT.md D11 要求的 RLS 越權測試亦尚未實作。

## 已知限制

目前實作狀態（M4.1 待辦完成）：

- **已完成**：M0 骨架／登入／配對／應用鎖、M1 日曆（含相片附件）、M2／M3 記帳與匯出、M4 生活（待辦、倒數、經期、親密）、日曆顯示篩選與顯示名稱（PROJECT.md §9、§6.14）。
- **本地提醒未做**：待辦到期、倒數、經期都不會通知，只能自己開 app 看。
- **OCR 未實作**；規劃為本機辨識、不上傳（PROJECT.md §4.4.3）。
- **本機 SQLite 未實作**（`src/data/db` 尚不存在），目前沒有離線資料層。
- **匯率未實作**（M3；固定／即時雙模式，PROJECT.md §4.2.4）。
- **匯入／匯出未實作**（M5；Excel／CSV／ICS 與完整備份，PROJECT.md §4.4、§5-N4）。
- **RLS 尚未在真實 Supabase 驗證**：建置過程中的 PGlite 語法驗證不等於 Supabase 驗證；S10 通過前，隱私分層不算完成（PROJECT.md §6.10、§10-R17）。
- **應用鎖只保護單一裝置**，不保護雲端資料（PROJECT.md §6.8）；截圖防護暫不實作（§6.7）。
- **交付方式未開始**：APK 與 TestFlight 尚未建立（PROJECT.md §6.6）；本版不上架（§4.5）。

## 文件

- [`PROJECT.md`](./PROJECT.md)：需求、資料模型、決策、里程碑、風險與待辦的**唯一來源**（§0、§14）。
- [`docs/adr/0001-foundation.md`](./docs/adr/0001-foundation.md)：M0 基礎決策記錄（Expo＋TypeScript、expo-router、Supabase＋RLS、本機優先同步、應用鎖、可見性分層）。
- 本 README 只說明如何安裝與執行，不是需求文件；功能範圍與驗收標準以 PROJECT.md 為準。
