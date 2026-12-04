# Supabase 設定步驟（LoveHouse M0）

> 目的：讓 app 能登入、配對、寫入資料。
> 你需要的東西：一個 Supabase 帳號（免費方案足夠兩人使用）、一個 email。
> 文件內的介面名稱可能隨 Supabase 改版而變動；步驟的**順序**不會變。

---

## 1. 建立專案

1. 到 <https://supabase.com> 註冊並登入。
2. 點 **New project**。
3. 填寫：
   - **Name**：`lovehouse`
   - **Database Password**：產生一組強密碼並**存起來**（之後忘記要重設）
   - **Region**：選最接近香港的（Singapore／Tokyo 都可以；選了就不要再搬）
4. 按 **Create new project**，等 1–3 分鐘初始化完成。

---

## 2. 取得兩個值

左側 **Project Settings**（齒輪）→ **API**（新版介面可能在 **Data API** 或 **API Keys**）：

| 要複製的 | 用途 | 注意 |
|---|---|---|
| **Project URL** | `EXPO_PUBLIC_SUPABASE_URL` | 形如 `https://abcdefgh.supabase.co` |
| **anon public**（或新版 `sb_publishable_...`）| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | 這是**公開**金鑰，可以進 app |

> ⚠️ **service_role**（或 `sb_secret_...`）**絕對不可**放進 `.env` 或 app。它會繞過所有 RLS，等於把整個資料庫交出去。

---

## 3. 建立資料表與 RLS

左側 **SQL Editor** → **New query** → 把
`supabase/migrations/0001_init.sql` 的全部內容貼上 → **Run**。
成功的話會看到 `Success. No rows returned`。

接著**每支各開一個 New query**，依序跑完：

| 順序 | 檔案 | 說明 |
|---|---|---|
| 1 | `0001_init.sql` | 帳號、配對、記帳核心表 ＋ RLS |
| 2 | `0002_grants.sql` | 補 `authenticated` 權限（idempotent） |
| 3 | `0003_calendar.sql` | 日曆事件與單次取消 |
| 4 | `0004_attachments.sql` | 附件中介資料 |
| 5 | `0005_storage.sql` | Storage bucket 與物件政策（**只能真實 Supabase**） |

跑完後到 **Storage** 確認 `calendar-attachments` 是 **Private**。

> ⚠️ **只能跑一次**。這個遷移檔不是 idempotent：`create policy` / `create trigger`
> 沒有 `if not exists`，重跑會報 already exists。若真的跑錯，最乾淨的做法是刪掉
> 專案重建（M0 階段還沒有正式資料，重建成本最低）。

### 3.1 補上資料表權限（若登入後出現 permission denied）

Supabase 新專案不一定會自動把 `public` 的資料表權限授予 `authenticated` 角色。
RLS 政策只決定「看得到哪些列」，**看不到的前提是角色本來就有這張表的權限**。

若登入後出現 `permission denied for table ledgers`（錯誤碼 `42501`），在 SQL Editor 跑這段：

```sql
-- LoveHouse：補上 authenticated 的權限（RLS 仍是最終守門員）
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- 之後 0002 建立的新表也自動套用
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
```

這段是 idempotent 的，重跑沒問題。它**不會**讓 `anon` 取得任何資料存取權。

---

## 4. 讓登入信含 6 位驗證碼（**最容易卡住的一步**）

預設的 Magic Link 信件只會給一條連結，但 LoveHouse 的登入畫面要你輸入 **6 位數字**
（app 沒有處理深層連結，`detectSessionInUrl: false`）。

1. 左側 **Authentication** → **Email Templates**（或 Sign In / Providers → Email）
2. 選 **Magic Link** 範本
3. 在內文加入這一行：

```
Your code is {{ .Token }}
```

4. 存檔。

> 若你想用「確認註冊（Confirm signup）」流程，該範本同樣要包含 `{{ .Token }}`。

### 免費方案的寄信限制（重要）

**自訂 SMTP 不是必需品**：`{{ .Token }}` 是範本變數，用 Supabase 內建寄信服務一樣會帶出 6 位碼。

真正的限制是**數量**：內建 SMTP 預設限制為每小時 **2 封**（官方文件數字，可能調整）。
兩人正常使用影響不大（登入狀態會保留，不會每次都寄信），但**開發測試期間反覆登入會很快用盡**。

- 撞到限制時的錯誤通常是 `email rate limit exceeded`。
- 這個上限**只能靠自訂 SMTP 提高**（`Project Settings → Auth → SMTP`）。
- 需要時可接 Resend／SendGrid 等服務，免費額度對兩人專案通常足夠。

參考：[Email templates](https://supabase.com/docs/guides/auth/auth-email-templates)、
[Passwordless email](https://supabase.com/docs/guides/auth/auth-email-passwordless)、
[Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)、
[Rate limits](https://supabase.com/docs/guides/auth/rate-limits)

---

## 5. 設定 `.env`

在專案根目錄：

```powershell
Copy-Item .env.example .env
```

然後編輯 `.env`：

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://你的專案代號.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=你的-anon-或-publishable-key
```

> `.env` 已經被 `.gitignore` 排除，不會進版本控制。

---

## 6. 重啟 app

環境變數是在打包時寫入的，**改 `.env` 一定要重啟**：

```powershell
# 停掉目前的伺服器，然後
npx expo start --lan
```

手機用 Expo Go 重新掃 QR。

---

## 7. 首次使用流程（兩支手機）

| 步驟 | 手機 A（你） | 手機 B（她） |
|---|---|---|
| 1 | 輸入自己的 email → 收 6 位碼 → 登入 | 同左，**用自己的 email** |
| 2 | 選「建立配對」→ 取得 6 碼邀請碼 | 選「加入配對」→ 輸入邀請碼 |
| 3 | 按「開始使用」 | 自動進入 |

之後兩支手機各自設定應用鎖（Face ID／PIN）。

---

## 8. 怎麼知道設定成功

三個層次，由淺入深：

1. **App 不再顯示「請先設定 Supabase」** → 代表 `.env` 讀到了。
2. **能收到 6 位驗證碼並登入** → 代表 URL／anon key 正確，Auth 正常。
3. **能建立配對並看到邀請碼** → 代表 `0001_init.sql` 執行成功、RPC 正常。

若第 3 步失敗，錯誤訊息通常會直接寫出原因（例如
`function app_create_couple() does not exist` → SQL 沒跑成功）。

---

## 9. 常見錯誤對照

| 現象 | 原因 | 處理 |
|---|---|---|
| 一直停在設定提示 | `.env` 沒建立或格式錯 | 確認檔名是 `.env`、兩個變數名完全一致、已重啟 |
| `Invalid API key` | 貼錯 key（貼到 service_role 或截斷） | 重貼 anon／publishable |
| 收不到驗證碼 | 沒加 `{{ .Token }}`、或觸發速率限制 | 改範本；等一小時再試 |
| `function ... does not exist` | SQL 沒跑或跑在不同專案 | 到 SQL Editor 確認 8 張表存在 |
| 手機連不到 Metro | 不同 Wi-Fi 或防火牆 | 同網段；允許 Node 通過防火牆；或用 `--tunnel` |

---

## 10. 安全提醒

- `anon` key 是公開的，**安全性來自 RLS**，不是來自隱藏 key。
- 我們的遷移已在 8 張表啟用 RLS；這代表「用她的帳號查不到你的私人帳本」是資料庫層擋的。
- 邀請碼用 `random()` 產生、沒有到期時間、沒有 rate limit（見 PROGRESS.md §5），
  正式對外使用前要補強。
