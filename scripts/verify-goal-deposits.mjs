/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 M2 的 0007 遷移與 RLS：
 * goals.visibility、goal_deposits 表，以及「私人／共同目標」的存款可見性。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、FK 漏掉都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：PGlite 不是 Supabase。驗證的是 SQL 語法與政策邏輯，
 * 不等於「已在真實 Supabase 上驗證」；也不包含 src/data/repos/goals.ts
 * 的三步補償流程（那是 TypeScript，需要 mock supabase client 才能測）。
 *
 * 用法：node scripts/verify-goal-deposits.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// PGlite 0.6.1 在 Node 23.10 上，內部非同步載入 wasm/data 會間歇性卡死。
// 解法：CJS 入口 + 自行 compile WASM + 明確傳 wasmModule / fsBundle。
// 與 scripts/verify-money.mjs 相同寫法（Node 23 與 24 都驗過）。
const require = createRequire(import.meta.url)
const { PGlite } = require('@electric-sql/pglite')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')

const pgliteDistDir = path.dirname(require.resolve('@electric-sql/pglite'))
const pgliteWasmModule = await WebAssembly.compile(
  await readFile(path.join(pgliteDistDir, 'pglite.wasm')),
)
const pgliteFsBundle = new Blob([await readFile(path.join(pgliteDistDir, 'pglite.data'))])

const MIGRATIONS = [
  'supabase/migrations/0001_init.sql',
  'supabase/migrations/0002_grants.sql',
  'supabase/migrations/0003_calendar.sql',
  'supabase/migrations/0004_attachments.sql',
  // 0005 是 Supabase Storage 專用，PGlite 沒有 storage schema，刻意跳過。
  'supabase/migrations/0006_money.sql',
  'supabase/migrations/0007_goal_deposits.sql',
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'

let failures = 0
const results = []

function pass(name, detail = '') {
  results.push(`PASS  ${name}${detail ? ' — ' + detail : ''}`)
}
function fail(name, reason) {
  failures += 1
  results.push(`FAIL  ${name} — ${reason}`)
}
function assert(name, condition, reason) {
  if (condition) pass(name)
  else fail(name, reason)
}

async function asUser(db, uid) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`)
}
async function asOwner(db) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
}
async function expectError(db, sql, params) {
  try {
    await db.query(sql, params)
    return null
  } catch (error) {
    return error.message
  }
}

async function main() {
  const db = new PGlite({
    extensions: { pgcrypto },
    wasmModule: pgliteWasmModule,
    fsBundle: pgliteFsBundle,
  })

  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid
      language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated nologin;
    create role anon nologin;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  pass('Supabase 環境替身（auth.uid / authenticated）已建立')

  for (const file of MIGRATIONS) {
    try {
      await db.exec(await readFile(file, 'utf8'))
      pass(`migration 可執行 — ${file}`)
    } catch (error) {
      fail(`migration 可執行 — ${file}`, String(error.message).split('\n')[0])
      report()
      process.exit(1)
    }
  }

  await db.exec(`
    grant usage on schema public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
  `)

  // ---- schema ----
  const tables = await db.query(
    `select table_name from information_schema.tables where table_schema = 'public'`,
  )
  const tableNames = tables.rows.map((row) => row.table_name)
  assert('表存在：goal_deposits', tableNames.includes('goal_deposits'), '找不到 goal_deposits')

  const visibilityColumn = await db.query(
    `select is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public' and table_name = 'goals' and column_name = 'visibility'`,
  )
  const column = visibilityColumn.rows[0]
  assert('goals 有 visibility 欄位', Boolean(column), '找不到 goals.visibility')
  assert(
    'visibility 為 not null 且預設 personal',
    Boolean(column) && column.is_nullable === 'NO' && String(column.column_default).includes('personal'),
    `nullable=${column?.is_nullable}, default=${column?.column_default}`,
  )

  const rls = await db.query(
    `select relname from pg_class where relrowsecurity = true and relname = 'goal_deposits'`,
  )
  assert('goal_deposits 已啟用 RLS', rls.rows.length === 1, 'relrowsecurity 不是 true')

  const policies = await db.query(
    `select policyname from pg_policies
      where schemaname = 'public' and tablename = 'goal_deposits'
      order by policyname`,
  )
  assert(
    'goal_deposits 有 select/insert/update/delete 四條政策',
    policies.rows.length === 4,
    `只有 ${policies.rows.length} 條`,
  )

  const indexes = await db.query(
    `select indexdef from pg_indexes
      where schemaname = 'public' and tablename = 'goal_deposits'
        and indexname = 'goal_deposits_goal_occurred_idx'`,
  )
  assert(
    'goal_deposits 有 (goal_id, occurred_on desc) 索引',
    indexes.rows.length === 1 && indexes.rows[0].indexdef.toLowerCase().includes('occurred_on desc'),
    indexes.rows[0]?.indexdef ?? '找不到索引',
  )

  const fk = await db.query(
    `select confdeltype from pg_constraint where conname = 'goal_deposits_transaction_id_fkey'`,
  )
  assert(
    'transaction_id FK 為 on delete set null',
    fk.rows.length === 1 && fk.rows[0].confdeltype === 'n',
    `confdeltype=${fk.rows[0]?.confdeltype}`,
  )

  // ---- 配對與帳本 ----
  await asUser(db, USER_A)
  const invite = (await db.query(`select app_create_couple() as code`)).rows[0].code
  await asUser(db, USER_B)
  const coupleId = (await db.query(`select app_join_couple($1) as id`, [invite])).rows[0].id
  assert('A/B 配對成功', Boolean(coupleId), '回傳 couple id 為空')

  await asUser(db, USER_C)
  const third = await expectError(db, `select app_join_couple($1)`, [invite])
  assert('第三人無法加入', Boolean(third), '第三人竟然加入了')

  await asUser(db, USER_A)
  const ledgerA = (
    await db.query(
      `insert into ledgers (couple_id, kind, owner_user_id, name)
       values ($1, 'personal', $2, 'A 本地') returning id`,
      [coupleId, USER_A],
    )
  ).rows[0].id
  const walletA = (
    await db.query(
      `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
       values ($1, $2, $3, '現金', 'cash', 'HKD') returning id`,
      [coupleId, ledgerA, USER_A],
    )
  ).rows[0].id
  pass('A 可建立個人帳本與錢包')

  await asUser(db, USER_B)
  const ledgerB = (
    await db.query(
      `insert into ledgers (couple_id, kind, owner_user_id, name)
       values ($1, 'personal', $2, 'B 本地') returning id`,
      [coupleId, USER_B],
    )
  ).rows[0].id
  const walletB = (
    await db.query(
      `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
       values ($1, $2, $3, 'B 現金', 'cash', 'HKD') returning id`,
      [coupleId, ledgerB, USER_B],
    )
  ).rows[0].id
  pass('B 可建立個人帳本與錢包')

  // ---- 目標：預設私人 + 共同 ----
  await asUser(db, USER_A)

  const personalGoalId = (
    await db.query(
      `insert into goals (couple_id, ledger_id, owner_user_id, name, target_minor)
       values ($1, $2, $3, 'A 私人目標', 500000) returning id`,
      [coupleId, ledgerA, USER_A],
    )
  ).rows[0].id
  const personalGoal = await db.query(`select visibility from goals where id = $1`, [personalGoalId])
  assert(
    '未指定 visibility 的目標預設為 personal',
    personalGoal.rows[0]?.visibility === 'personal',
    `visibility=${personalGoal.rows[0]?.visibility}`,
  )

  const badVisibility = await expectError(
    db,
    `insert into goals (couple_id, ledger_id, owner_user_id, name, target_minor, visibility)
     values ($1, $2, $3, '壞目標', 1000, 'shared')`,
    [coupleId, ledgerA, USER_A],
  )
  assert('visibility 只接受 personal / couple', Boolean(badVisibility), '竟然接受 shared')

  const coupleGoalId = (
    await db.query(
      `insert into goals (couple_id, ledger_id, owner_user_id, name, target_minor, visibility)
       values ($1, $2, $3, '兩人旅行基金', 800000, 'couple') returning id`,
      [coupleId, ledgerA, USER_A],
    )
  ).rows[0].id
  pass('A 可建立共同目標（visibility = couple）')

  // ---- 存款紀錄 ----
  const today = '2026-12-03'
  const insertDeposit = async (goalId, walletId, amountMinor, note, occurredOn = today) =>
    (
      await db.query(
        `insert into goal_deposits
           (couple_id, goal_id, wallet_id, amount_minor, occurred_on, note, created_by)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [coupleId, goalId, walletId, amountMinor, occurredOn, note, USER_A],
      )
    ).rows[0].id

  const personalDepositId = await insertDeposit(personalGoalId, walletA, 10000, '第一次存入')
  await insertDeposit(personalGoalId, walletA, -2000, '提出一些', '2026-12-02')
  const sharedDepositId = await insertDeposit(coupleGoalId, walletA, 50000, '共同目標存入')
  pass('可建立存款紀錄（含正數存入、負數提出）', personalDepositId && sharedDepositId ? '' : 'id 為空')

  const zeroAmount = await expectError(
    db,
    `insert into goal_deposits
       (couple_id, goal_id, wallet_id, amount_minor, occurred_on, created_by)
     values ($1, $2, $3, 0, $4, $5)`,
    [coupleId, personalGoalId, walletA, today, USER_A],
  )
  assert('amount_minor = 0 被拒絕', Boolean(zeroAmount), '竟然允許 0 元存款')

  const aDeposits = await db.query(`select count(*)::int as n from goal_deposits`)
  assert('A 看得到自己的 3 筆存款', aDeposits.rows[0].n === 3, `A 看到 ${aDeposits.rows[0].n} 筆`)

  // ---- B 的可見性 ----
  await asUser(db, USER_B)
  const bGoals = await db.query(`select name from goals order by name`)
  const bGoalNames = bGoals.rows.map((row) => row.name)
  assert(
    'B 看不到 A 的私人目標',
    !bGoalNames.includes('A 私人目標'),
    `B 看到：${bGoalNames.join(', ')}`,
  )
  assert(
    'B 看得到 A 建立的共同目標',
    bGoalNames.includes('兩人旅行基金'),
    `B 只看到：${bGoalNames.join(', ')}`,
  )

  const bDeposits = await db.query(`select count(*)::int as n from goal_deposits`)
  assert('B 只看到共同目標的 1 筆存款', bDeposits.rows[0].n === 1, `B 看到 ${bDeposits.rows[0].n} 筆`)

  const bPersonalDeposits = await db.query(
    `select count(*)::int as n from goal_deposits where goal_id = $1`,
    [personalGoalId],
  )
  assert(
    'B 看不到 A 私人目標的存款',
    bPersonalDeposits.rows[0].n === 0,
    `B 看到 ${bPersonalDeposits.rows[0].n} 筆`,
  )

  const bInsertPersonal = await expectError(
    db,
    `insert into goal_deposits
       (couple_id, goal_id, wallet_id, amount_minor, occurred_on, created_by)
     values ($1, $2, $3, 1000, $4, $5)`,
    [coupleId, personalGoalId, walletB, today, USER_B],
  )
  assert('B 不能寫入 A 私人目標的存款', Boolean(bInsertPersonal), 'B 竟然寫入了')

  const bInsertShared = await expectError(
    db,
    `insert into goal_deposits
       (couple_id, goal_id, wallet_id, amount_minor, occurred_on, created_by)
     values ($1, $2, $3, 30000, $4, $5)`,
    [coupleId, coupleGoalId, walletB, today, USER_B],
  )
  assert('B 可寫入共同目標的存款', bInsertShared === null, `失敗：${bInsertShared}`)

  const bSharedDeposits = await db.query(
    `select count(*)::int as n from goal_deposits where goal_id = $1`,
    [coupleGoalId],
  )
  assert(
    'B 看得到共同目標的 2 筆存款（A 一筆 + B 一筆）',
    bSharedDeposits.rows[0].n === 2,
    `B 看到 ${bSharedDeposits.rows[0].n} 筆`,
  )

  await asUser(db, USER_A)
  const aSharedDeposits = await db.query(
    `select count(*)::int as n from goal_deposits where goal_id = $1`,
    [coupleGoalId],
  )
  assert(
    'A 也看得到 B 存入共同目標的那一筆',
    aSharedDeposits.rows[0].n === 2,
    `A 看到 ${aSharedDeposits.rows[0].n} 筆`,
  )

  // ---- 交易一致性：共同目標的存款交易必須是 visibility = couple + attribution = shared ----
  // 0001 的 transactions_check_visibility：personal 帳本 + self 必須 personal、
  // + shared 必須 couple。共同目標要讓 B 看得到交易，只能記成 shared（goals.ts 的做法）。
  const personalTransaction = await expectError(
    db,
    `insert into transactions
       (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, fx_rate,
        base_amount_minor, occurred_on, payer_user_id, attribution, visibility_scope, ocr_status)
     values ($1, $2, $3, 'transfer', -10000, 'HKD', 1, 10000, $4, $5, 'self', 'personal', 'confirmed')`,
    [coupleId, ledgerA, walletA, today, USER_A],
  )
  assert(
    '私人目標的存款交易（self/personal）可寫入',
    personalTransaction === null,
    `失敗：${personalTransaction}`,
  )

  // 共同目標的存款由 B 操作：交易記在 B 的帳本／錢包，payer 必須是 B 本人。
  await asUser(db, USER_B)
  const sharedTransaction = await expectError(
    db,
    `insert into transactions
       (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, fx_rate,
        base_amount_minor, occurred_on, payer_user_id, attribution, visibility_scope, ocr_status)
     values ($1, $2, $3, 'transfer', -30000, 'HKD', 1, 30000, $4, $5, 'shared', 'couple', 'confirmed')`,
    [coupleId, ledgerB, walletB, today, USER_B],
  )
  assert(
    '共同目標的存款交易（shared/couple）可寫入',
    sharedTransaction === null,
    `失敗：${sharedTransaction}`,
  )

  const wrongShared = await expectError(
    db,
    `insert into transactions
       (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, fx_rate,
        base_amount_minor, occurred_on, payer_user_id, attribution, visibility_scope, ocr_status)
     values ($1, $2, $3, 'transfer', -30000, 'HKD', 1, 30000, $4, $5, 'self', 'couple', 'confirmed')`,
    [coupleId, ledgerB, walletB, today, USER_B],
  )
  assert('self 交易不可標成 couple 可見（0001 觸發器）', Boolean(wrongShared), '竟然允許')

  // ---- update / delete 政策 ----
  // repo 的 deposit 會 update 回填 transaction_id；步驟 4 失敗時會 delete 補償。
  await asUser(db, USER_A)
  const aUpdate = await db.query(
    `update goal_deposits set note = '已更新' where id = $1 returning id`,
    [personalDepositId],
  )
  assert(
    'A 可更新自己的存款紀錄（回填 transaction_id 用）',
    aUpdate.rows.length === 1,
    `影響 ${aUpdate.rows.length} 列`,
  )

  await asUser(db, USER_B)
  const bUpdatePersonal = await db.query(
    `update goal_deposits set note = 'B 偷改' where id = $1 returning id`,
    [personalDepositId],
  )
  assert(
    'B 改不到 A 私人目標的存款',
    bUpdatePersonal.rows.length === 0,
    `B 改了 ${bUpdatePersonal.rows.length} 列`,
  )

  const bDeletePersonal = await db.query(
    `delete from goal_deposits where id = $1 returning id`,
    [personalDepositId],
  )
  assert(
    'B 刪不掉 A 私人目標的存款',
    bDeletePersonal.rows.length === 0,
    `B 刪了 ${bDeletePersonal.rows.length} 列`,
  )

  await asUser(db, USER_A)
  const aDelete = await db.query(
    `delete from goal_deposits where id = $1 returning id`,
    [personalDepositId],
  )
  assert(
    'A 可刪除自己的存款紀錄（補償刪除用）',
    aDelete.rows.length === 1,
    `影響 ${aDelete.rows.length} 列`,
  )

  await asOwner(db)
  report()
  process.exit(failures === 0 ? 0 : 1)
}

function report() {
  console.log(results.join('\n'))
  console.log('')
  console.log(
    failures === 0 ? `全部通過（${results.length} 項）` : `失敗 ${failures} 項 / 共 ${results.length} 項`,
  )
}

main().catch((error) => {
  console.error('驗證腳本本身出錯：', error)
  process.exit(1)
})
