import type { Minor } from '../../lib/money'
import type { Attribution } from '../../lib/report/attribution'

/**
 * 領域型別 — 與 supabase/migrations/0001_init.sql 對應。
 *
 * 刻意與資料庫欄位同名（snake_case 只在 repository 內轉換），
 * 讓 UI 層完全不知道資料庫長什麼樣（PROJECT.md §8 架構紀律 2）。
 */

export type VisibilityScope = 'personal' | 'couple'
export type LedgerKind = 'personal' | 'trip'
export type WalletType = 'cash' | 'bank' | 'credit' | 'receivable' | 'payable'
export type TransactionKind = 'expense' | 'income' | 'transfer'
export type OcrStatus = 'none' | 'recognized' | 'confirmed'

export interface Ledger {
  readonly id: string
  readonly coupleId: string
  readonly kind: LedgerKind
  /** personal 必填；trip 為 null（§7.3-10） */
  readonly ownerUserId: string | null
  readonly name: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
}

export interface Trip {
  readonly id: string
  readonly ledgerId: string
  readonly name: string
  readonly destination: string | null
  readonly startsOn: string
  readonly endsOn: string | null
  readonly budgetMinor: Minor | null
  readonly fxMode: 'fixed' | 'live'
  readonly fixedFxRate: number | null
  readonly settlementCurrency: string
  readonly status: 'ongoing' | 'finished'
}

export interface Wallet {
  readonly id: string
  readonly coupleId: string
  readonly ledgerId: string
  readonly ownerUserId: string
  readonly name: string
  readonly type: WalletType
  readonly openingBalanceMinor: Minor
  readonly currency: string
  readonly archived: boolean
  /** 樂觀鎖版本（DB 有 version，UI 編輯時要帶回，否則第二次編輯一定衝突）。 */
  readonly version: number
}

export interface Transaction {
  readonly id: string
  readonly coupleId: string
  readonly ledgerId: string
  readonly walletId: string
  readonly categoryId: string | null
  readonly kind: TransactionKind
  readonly amountMinor: Minor
  readonly currency: string
  readonly fxRate: number
  readonly baseAmountMinor: Minor
  readonly occurredOn: string
  readonly note: string | null
  readonly payerUserId: string
  readonly attribution: Attribution
  /** 付款人承擔比例，預設 0.5 */
  readonly splitRatio: number
  readonly visibilityScope: VisibilityScope
  readonly ocrStatus: OcrStatus
  readonly transferGroupId: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

// ---------------------------------------------------------------------------
// 日曆（M1）
//
// 時間刻意拆成「日期 + 時間」兩個欄位，不用 timestamptz：
// 兩人都住在同一時區，拆開後跨日、全日事件、每週重複都不必處理 DST。
// ---------------------------------------------------------------------------

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface Recurrence {
  readonly freq: RecurrenceFreq
  /** 每 N 個週期，>= 1 */
  readonly interval: number
  /** 0=週日 … 6=週六；僅 weekly 使用 */
  readonly byWeekday?: readonly number[]
  /** 截止日（含），YYYY-MM-DD */
  readonly until?: string | null
  /** 次數上限（由系列首日計算） */
  readonly count?: number | null
}

export interface CalendarEvent {
  readonly id: string
  readonly coupleId: string
  readonly ownerId: string
  readonly title: string
  readonly notes: string | null
  /** 起始日期 YYYY-MM-DD */
  readonly startsOn: string
  /** 起始時間 HH:MM；全日事件為 null */
  readonly startsAt: string | null
  /** 結束日期；null 表示與 startsOn 同日 */
  readonly endsOn: string | null
  /** 結束時間 HH:MM */
  readonly endsAt: string | null
  readonly allDay: boolean
  readonly recurrence: Recurrence | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

/** 只刪這一次：把某個發生日期標記為取消，不動整個系列。 */
export interface EventException {
  readonly id: string
  readonly eventId: string
  /** 被取消的那一天，YYYY-MM-DD */
  readonly occurrenceDate: string
  readonly kind: 'cancelled'
}

export interface NewCalendarEvent {
  readonly title: string
  readonly notes: string | null
  readonly startsOn: string
  readonly startsAt: string | null
  readonly endsOn: string | null
  readonly endsAt: string | null
  readonly allDay: boolean
  readonly recurrence: Recurrence | null
}

export interface CalendarEventRepo {
  /** 取回與範圍可能重疊的事件（含重複系列），由呼叫方用 expandOccurrences 展開。 */
  listBetween(rangeStart: string, rangeEnd: string): Promise<readonly CalendarEvent[]>
  /** 取回範圍內被取消的單次發生日期。 */
  listCancelledOccurrences(rangeStart: string, rangeEnd: string): Promise<readonly EventException[]>
  create(input: NewCalendarEvent): Promise<CalendarEvent>
  update(id: string, patch: NewCalendarEvent, expectedVersion: number): Promise<CalendarEvent>
  /** 軟刪除整個系列（含所有發生日期）。 */
  remove(id: string, expectedVersion: number): Promise<void>
  /** 只取消某一天的發生。 */
  cancelOccurrence(eventId: string, occurrenceDate: string): Promise<void>
}

// ---------------------------------------------------------------------------
// 附件（M1，方案 B：本機原圖 + 雲端壓縮版 + 按需下載）
//
// 決策見 PROJECT.md §6.12：
// - 原圖只留在拍照那部手機，不上傳
// - 上傳的是壓縮版（目標 <= 300 KB）
// - 對方打開事件時才換短效簽名 URL 下載，不是一次同步全部
// - 刪事件時一併刪雲端
// ---------------------------------------------------------------------------

export interface Attachment {
  readonly id: string
  readonly coupleId: string
  readonly eventId: string
  readonly ownerId: string
  readonly mime: string
  readonly bytes: number
  readonly width: number | null
  readonly height: number | null
  readonly createdAt: string
  readonly deletedAt: string | null
}

export interface UploadAttachmentInput {
  readonly eventId: string
  /** 已壓縮好的本機檔案 URI */
  readonly localUri: string
  readonly mime: string
  readonly bytes: number
  readonly width: number | null
  readonly height: number | null
}

export interface AttachmentRepo {
  /** 一次取回多個事件的附件中介資料（清單頁一次查完，避免 N+1）。 */
  listByEvents(eventIds: readonly string[]): Promise<readonly Attachment[]>
  /** 上傳壓縮版並寫入中介資料。 */
  upload(input: UploadAttachmentInput): Promise<Attachment>
  /** 取得短效簽名 URL；呼叫方負責快取，避免重複請求。 */
  createDownloadUrl(attachment: Attachment, expiresInSeconds?: number): Promise<string>
  /** 刪除雲端物件並軟刪除中介資料。 */
  remove(id: string): Promise<void>
}

// ---------------------------------------------------------------------------
// 記帳（M2）
//
// 核心規則（PROJECT.md §4.2、§7.3）：
// - 每人一本個人帳本（各自看不到對方的）；旅行帳本兩人共用。
// - 轉帳 = 一個 TransferGroup + 兩筆 Transaction；兩筆都不計入收支。
// - 轉帳交易用**帶正負號**的 amountMinor 表示方向：轉出負、轉入正（同組相加為 0）。
// - OCR 狀態 recognized（未確認）不得計入報表（§7.3-11）。
// ---------------------------------------------------------------------------

export interface WalletDraft {
  readonly name: string
  readonly type: WalletType
  readonly currency: string
  readonly openingBalanceMinor: Minor
}

export interface WalletRepo {
  listByLedger(ledgerId: string): Promise<readonly Wallet[]>
  create(ledgerId: string, draft: WalletDraft): Promise<Wallet>
  update(id: string, draft: WalletDraft, expectedVersion: number): Promise<Wallet>
  /** 歸檔（不是刪除）：歷史交易仍然對得上（§7.3-6）。 */
  setArchived(id: string, archived: boolean, expectedVersion: number): Promise<void>
}

export interface Category {
  readonly id: string
  readonly coupleId: string
  readonly ledgerId: string
  readonly name: string
  readonly kind: 'expense' | 'income'
  readonly icon: string | null
  readonly color: string | null
  readonly parentId: string | null
}

export interface CategoryDraft {
  readonly name: string
  readonly kind: 'expense' | 'income'
  readonly icon?: string | null
  readonly color?: string | null
}

export interface CategoryRepo {
  listByLedger(ledgerId: string): Promise<readonly Category[]>
  create(ledgerId: string, draft: CategoryDraft): Promise<Category>
  update(id: string, draft: CategoryDraft): Promise<Category>
  /** 軟刪除：既有交易不可孤兒化（§7.3-6），所以只標記 deleted_at。 */
  softDelete(id: string): Promise<void>
}

export interface TransactionDraft {
  readonly walletId: string
  readonly categoryId: string | null
  readonly kind: TransactionKind
  /** 原幣金額（最小單位整數）。轉帳時帶正負號，見上方說明。 */
  readonly amountMinor: Minor
  readonly currency: string
  readonly fxRate: number
  /** 換算成帳本結算幣別後的金額 */
  readonly baseAmountMinor: Minor
  readonly occurredOn: string
  readonly note: string | null
  readonly attribution: Attribution
  readonly splitRatio: number
  readonly attachmentId?: string | null
}

export interface TransactionRepo {
  /**
   * 取某帳本在某段日期內的交易，**而且包含對方付的 shared 交易**。
   *
   * 為什麼要一起查：§4.2.5-4 說「共享交易只有一筆，兩邊報表都從它計算」。
   * 只查自己的 ledger 會漏掉對方刷卡、但算兩人共同的那一筆。
   * RLS 會自動擋掉不該看的列，這裡不必也不能自己過濾。
   */
  listByRange(ledgerId: string, startDate: string, endDate: string): Promise<readonly Transaction[]>
  create(ledgerId: string, draft: TransactionDraft): Promise<Transaction>
  update(id: string, draft: TransactionDraft, expectedVersion: number): Promise<Transaction>
  softDelete(id: string, expectedVersion: number): Promise<void>
}

export interface TransferDraft {
  readonly fromWalletId: string
  readonly toWalletId: string
  readonly amountMinor: Minor
  readonly feeMinor: Minor
  readonly occurredOn: string
  readonly note: string | null
}

export interface TransferGroup {
  readonly id: string
  readonly coupleId: string
  readonly fromWalletId: string
  readonly toWalletId: string
  readonly amountMinor: Minor
  readonly feeMinor: Minor
  readonly occurredOn: string
  readonly note: string | null
  readonly version: number
}

export interface TransferRepo {
  /** 建立轉帳：一個 group ＋ 兩筆成對交易（§7.3-1）。 */
  create(ledgerId: string, draft: TransferDraft): Promise<TransferGroup>
  listByRange(ledgerId: string, startDate: string, endDate: string): Promise<readonly TransferGroup[]>
  /**
   * 整組軟刪除：兩腿一起標記 deleted_at，避免只刪一腿造成帳目不平衡。
   * （轉帳不能只改一腿，要嘛整組刪掉重記。）
   */
  softDeleteGroup(groupId: string): Promise<void>
}

/** 存錢目標的可見性：私人（只有我）／共同（兩人共享）。 */
export type GoalVisibility = 'personal' | 'couple'

export interface Goal {
  readonly id: string
  readonly coupleId: string
  readonly ledgerId: string
  readonly ownerUserId: string
  readonly name: string
  readonly targetMinor: Minor
  readonly savedMinor: Minor
  readonly currency: string
  readonly targetDate: string | null
  readonly linkedWalletId: string | null
  readonly archived: boolean
  readonly version: number
  readonly visibility: GoalVisibility
}

export interface GoalDraft {
  readonly name: string
  readonly targetMinor: Minor
  readonly currency: string
  readonly targetDate: string | null
  readonly linkedWalletId: string | null
  readonly visibility: GoalVisibility
}

/**
 * 存錢目標的一筆存款／提出紀錄（2026-12-03）。
 *
 * 金錢語意（使用者選定的方案 A）：
 * - 存款會**真的從選定錢包扣錢**，提出會把錢放回錢包。
 * - 因此每一筆紀錄都連帶一筆交易：存款是「轉出」（amount_minor 負），
 *   提出是「轉入」（amount_minor 正）。轉帳不計入收支，所以月結不受影響。
 * - 歷史只在目標詳情頁顯示，不混進月結交易列表。
 */
export interface GoalDeposit {
  readonly id: string
  readonly goalId: string
  readonly walletId: string
  /** 正數＝存入，負數＝提出 */
  readonly amountMinor: Minor
  readonly occurredOn: string
  readonly note: string | null
  readonly createdBy: string
  readonly createdAt: string
  /** 連帶產生的交易 id（失敗時為 null，正常不該是 null） */
  readonly transactionId: string | null
}

export interface GoalDepositDraft {
  /** 正數＝存入，負數＝提出（不可為 0） */
  readonly amountMinor: Minor
  readonly walletId: string
  readonly occurredOn: string
  readonly note: string | null
}

export interface GoalRepo {
  listByLedger(ledgerId: string): Promise<readonly Goal[]>
  create(ledgerId: string, draft: GoalDraft): Promise<Goal>
  update(id: string, draft: GoalDraft, expectedVersion: number): Promise<Goal>
  /**
   * 存入／提出：寫入一筆 GoalDeposit ＋ 一筆對應交易（轉出／轉入），
   * 並更新 goal.savedMinor。三步必須一致，失敗要補償（§7.3）。
   */
  deposit(goalId: string, draft: GoalDepositDraft): Promise<GoalDeposit>
  /** 某個目標的存款歷史（新到舊）。 */
  listDeposits(goalId: string): Promise<readonly GoalDeposit[]>
}

export interface TripDraft {
  readonly name: string
  readonly destination: string | null
  readonly startsOn: string
  readonly endsOn: string | null
  readonly budgetMinor: Minor | null
  readonly fxMode: 'fixed' | 'live'
  readonly fixedFxRate: number | null
  readonly settlementCurrency: string
}

export interface TripRepo {
  list(): Promise<readonly Trip[]>
  get(tripId: string): Promise<Trip | null>
  create(draft: TripDraft): Promise<Trip>
  /**
   * trips 表沒有 version 欄位（0001），所以不做樂觀鎖；
   * 要真正的樂觀鎖需要一支 migration 補欄位（見 PROGRESS 已知缺口）。
   */
  update(tripId: string, draft: TripDraft): Promise<Trip>
}

export interface LedgerRepo {
  /** 取得（必要時建立）目前使用者的個人帳本。 */
  ensurePersonal(): Promise<Ledger>
  /** 旅行帳本清單。 */
  listTripLedgers(): Promise<readonly Ledger[]>
}

/** 月結聚合結果（純函式輸出，供 UI 直接顯示）。 */
export interface MonthSummary {
  readonly incomeMinor: Minor
  readonly expenseMinor: Minor
  readonly netMinor: Minor
  readonly transferMinor: Minor
  readonly transactionCount: number
  readonly byCategory: readonly {
    readonly categoryId: string | null
    readonly expenseMinor: Minor
  }[]
}

// ---------------------------------------------------------------------------
// 審計（M3.4）
//
// audit_logs 是 append-only（0001：只可 insert、只可讀自己 couple）。
// 每次修改或刪除交易都會寫一筆（§7.3-3），這裡只負責讀出來給人看。
// ---------------------------------------------------------------------------

export interface AuditEntry {
  readonly id: string
  /** 目前只有 'transactions' */
  readonly entity: string
  readonly entityId: string
  readonly actorUserId: string
  /** 修改前／後的快照；刪除時 after 為 null */
  readonly before: unknown | null
  readonly after: unknown | null
  readonly at: string
}

export interface AuditRepo {
  /** 某個實體的修改歷史（新到舊）。 */
  listForEntity(entity: string, entityId: string): Promise<readonly AuditEntry[]>
}

// ---------------------------------------------------------------------------
// 生活（M4.1）：待辦清單
//
// 兩人共享（PROJECT.md §4.2.8、Q26）：看得到哪些列由 RLS 決定，這裡不過濾。
// 指派（assigneeUserId）只是「誰負責」，**不是可見性開關**（§4.3）。
// 完成與否用 doneAt：null＝未完成，有值＝完成時間。
// 到期日 dueOn 可為 null（未定日期）。
// ---------------------------------------------------------------------------

export interface Todo {
  readonly id: string
  readonly coupleId: string
  readonly ownerId: string
  readonly title: string
  readonly notes: string | null
  /** null＝不指定；否則必須是同 couple 成員（RLS 檢查）。 */
  readonly assigneeUserId: string | null
  /** 到期日 YYYY-MM-DD；null＝未定日期。 */
  readonly dueOn: string | null
  /** 完成時間 ISO；null＝未完成。 */
  readonly doneAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

/** 新增或編輯待辦時可寫的欄位（couple / owner / done 不在此）。 */
export interface NewTodo {
  readonly title: string
  readonly notes: string | null
  readonly assigneeUserId: string | null
  readonly dueOn: string | null
}

export interface TodoRepo {
  /** 未刪除的待辦（排序交給 src/features/life/todoGrouping.ts 的純函式）。 */
  list(): Promise<readonly Todo[]>
  create(input: NewTodo): Promise<Todo>
  update(id: string, input: NewTodo, expectedVersion: number): Promise<Todo>
  /** 勾選／取消完成；完成時間由應用層寫入（與日曆刪除時間同一取捨）。 */
  setDone(id: string, done: boolean, expectedVersion: number): Promise<Todo>
  /** 軟刪除（§7.1）；兩人共用清單，誤刪可追回。 */
  remove(id: string, expectedVersion: number): Promise<void>
}

// ---------------------------------------------------------------------------
// 生活（M4.2）：倒數／紀念日
//
// 兩人共享（PROJECT.md §4.2.8、Q26），沒有指派概念。
// targetOn 可為過去（已過天數）或未來（倒數）；repeatsYearly＝每年重複。
// 「下一次是哪一天」由 src/features/life/countdownMath.ts 的純函式算，
// 資料庫只存原始日期（§4.3）。
// ---------------------------------------------------------------------------

export interface Countdown {
  readonly id: string
  readonly coupleId: string
  readonly ownerId: string
  readonly title: string
  readonly notes: string | null
  /** 目標日 YYYY-MM-DD；可為過去或未來。 */
  readonly targetOn: string
  /** 每年重複（以月／日計算下一次；2月29日平年以2月28日計）。 */
  readonly repeatsYearly: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

/** 新增或編輯倒數時可寫的欄位（couple / owner 不在此）。 */
export interface NewCountdown {
  readonly title: string
  readonly notes: string | null
  readonly targetOn: string
  readonly repeatsYearly: boolean
}

export interface CountdownRepo {
  /** 未刪除的倒數（分組與排序交給 countdownMath.ts）。 */
  list(): Promise<readonly Countdown[]>
  create(input: NewCountdown): Promise<Countdown>
  update(id: string, input: NewCountdown, expectedVersion: number): Promise<Countdown>
  /** 軟刪除（§7.1）；兩人共用，誤刪可追回。 */
  remove(id: string, expectedVersion: number): Promise<void>
}

// ---------------------------------------------------------------------------
// 生活（M4.3）：經期＋親密
//
// 兩人共享（PROJECT.md §4.2.8、Q26）；**不加第二道 PIN**（2026-12-04 決定），
// 裝置層保護沿用 §6.8 的 app 鎖。
//
// 經期只記「開始日」：週期長度、下次預測、易孕期全部由
// src/features/life/periodMath.ts 的純函式算，資料庫不存衍生值（§4.3）。
// 親密記日期＋心情（短文字，介面固定選項）＋備註；不進任何統計。
// ---------------------------------------------------------------------------

export interface PeriodLog {
  readonly id: string
  readonly coupleId: string
  readonly ownerId: string
  /** 經期開始日 YYYY-MM-DD；不得是未來日期（應用層驗證）。 */
  readonly startedOn: string
  readonly note: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

export interface NewPeriodLog {
  readonly startedOn: string
  readonly note: string | null
}

export interface PeriodLogRepo {
  /** 未刪除的經期記錄，新的在前。 */
  list(): Promise<readonly PeriodLog[]>
  create(input: NewPeriodLog): Promise<PeriodLog>
  update(id: string, input: NewPeriodLog, expectedVersion: number): Promise<PeriodLog>
  /** 軟刪除（§7.1）。 */
  remove(id: string, expectedVersion: number): Promise<void>
}

export interface IntimacyLog {
  readonly id: string
  readonly coupleId: string
  readonly ownerId: string
  readonly occurredOn: string
  /** 心情短文字（介面固定選項）；可為 null。 */
  readonly mood: string | null
  readonly note: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
  readonly deletedAt: string | null
}

export interface NewIntimacyLog {
  readonly occurredOn: string
  readonly mood: string | null
  readonly note: string | null
}

export interface IntimacyLogRepo {
  /** 未刪除的親密記錄，新的在前。 */
  list(): Promise<readonly IntimacyLog[]>
  create(input: NewIntimacyLog): Promise<IntimacyLog>
  update(id: string, input: NewIntimacyLog, expectedVersion: number): Promise<IntimacyLog>
  /** 軟刪除（§7.1）。 */
  remove(id: string, expectedVersion: number): Promise<void>
}

// ---------------------------------------------------------------------------
// 顯示名稱（2026-12-04 使用者要求）
//
// 兩人各自可以設定自己的名稱（例：Michael、Vivian），
// 用在日曆篩選、待辦指派、共同支出、旅行結算等「我／對方」的位置。
// 未設定時畫面退回「我／對方」。資料在 0011_member_profiles.sql。
// ---------------------------------------------------------------------------

export interface MemberProfile {
  readonly userId: string
  readonly coupleId: string
  readonly displayName: string
  readonly version: number
  readonly updatedAt: string
}

export interface MemberProfileRepo {
  /** 目前 couple 的兩個名稱（RLS 限制；未設定的人不會有列）。 */
  list(): Promise<readonly MemberProfile[]>
  /** 建立或更新自己的名稱（upsert；version 由 0011 的觸發器維護）。 */
  saveMyName(displayName: string): Promise<MemberProfile>
}
