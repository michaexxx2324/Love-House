/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）實際執行 supabase/migrations/0001_init.sql，
 * 並驗證 RLS 的關鍵行為。
 *
 * 為什麼要這樣做：SQL 檔如果只靠肉眼檢查，語法錯、政策寫反都不會有人發現。
 * 這裡會建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實說明）：PGlite 不是 Supabase。它不包含 Supabase 的 auth schema、
 * RLS 的 JWT 來源、以及預設權限設定。這裡驗證的是「SQL 語法與政策邏輯」，
 * 不等於「已在真實 Supabase 上驗證」。
 *
 * 用法：node scripts/verify-migration.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// 為什麼不用 ESM import，而且還要自己載 WASM：
// 本機預設的 Node v23.10.0 上，PGlite 0.6.1 初始化時會自己非同步載入
// dist/pglite.wasm 與 dist/pglite.data；那段內部載入會間歇性卡住
// （行程不結束、不報錯、CPU 幾乎為 0）。只改 CJS 仍然會卡。
// 穩定做法：用 CJS 入口 + 自行 compile WASM + 明確傳 wasmModule / fsBundle。
// Node 24 不需要這個繞法，但照樣能跑（兩種 Node 都驗過）。
const require = createRequire(import.meta.url)
const { PGlite } = require('@electric-sql/pglite')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')

const pgliteDistDir = path.dirname(require.resolve('@electric-sql/pglite'))
const pgliteWasmModule = await WebAssembly.compile(
  await readFile(path.join(pgliteDistDir, 'pglite.wasm')),
)
const pgliteFsBundle = new Blob([await readFile(path.join(pgliteDistDir, 'pglite.data'))])

const MIGRATION = 'supabase/migrations/0001_init.sql'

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
  const sql = await readFile(MIGRATION, 'utf8')
  const db = new PGlite({
    extensions: { pgcrypto },
    wasmModule: pgliteWasmModule,
    fsBundle: pgliteFsBundle,
  })

  // ---- 模擬 Supabase 環境 ----
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid
      language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role authenticated nologin;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  pass('Supabase 環境替身（auth.uid / authenticated）已建立')

  // ---- 1. 執行遷移 ----
  try {
    await db.exec(sql)
    pass('migration 可執行', MIGRATION)
  } catch (error) {
    fail('migration 可執行', String(error.message).split('\n')[0])
    report()
    process.exit(1)
  }

  // Supabase 會給 public schema 的 authenticated 預設權限，這裡補上
  await db.exec(`
    grant usage on schema public to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
  `)

  // ---- 2. 表存在 ----
  const expected = [
    'couples',
    'couple_members',
    'ledgers',
    'trips',
    'wallets',
    'categories',
    'transactions',
    'audit_logs',
  ]
  const tables = await db.query(
    `select table_name from information_schema.tables where table_schema = 'public'`,
  )
  const names = tables.rows.map((r) => r.table_name)
  for (const t of expected) {
    assert(`表存在：${t}`, names.includes(t), `找不到 ${t}`)
  }

  // ---- 3. 配對流程 ----
  await asUser(db, USER_A)
  let inviteCode = null
  try {
    const created = await db.query(`select app_create_couple() as code`)
    inviteCode = created.rows[0]?.code
    assert('A 可建立配對並取得邀請碼', typeof inviteCode === 'string' && inviteCode.length >= 4, '回傳值為空')
  } catch (error) {
    fail('A 可建立配對', String(error.message).split('\n')[0])
  }

  await asUser(db, USER_B)
  let coupleId = null
  try {
    const joined = await db.query(`select app_join_couple($1) as id`, [inviteCode])
    coupleId = joined.rows[0]?.id
    assert('B 可用邀請碼加入', Boolean(coupleId), '回傳 couple id 為空')
  } catch (error) {
    fail('B 可用邀請碼加入', String(error.message).split('\n')[0])
  }

  await asUser(db, USER_C)
  const thirdError = await expectError(db, `select app_join_couple($1)`, [inviteCode])
  assert('第三人無法加入（上限 2 人）', Boolean(thirdError), '第三人竟然加入了')

  if (!coupleId) {
    report()
    process.exit(1)
  }

  // ---- 4. A 建立個人帳本與錢包 ----
  await asUser(db, USER_A)
  let ledgerA = null
  let walletA = null
  try {
    const l = await db.query(
      `insert into ledgers (couple_id, kind, owner_user_id, name) values ($1, 'personal', $2, 'A 的本地帳本') returning id`,
      [coupleId, USER_A],
    )
    ledgerA = l.rows[0].id
    const w = await db.query(
      `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
       values ($1, $2, $3, '錢包 A', 'cash', 'HKD') returning id`,
      [coupleId, ledgerA, USER_A],
    )
    walletA = w.rows[0].id
    pass('A 可建立個人帳本與錢包')
  } catch (error) {
    fail('A 可建立個人帳本與錢包', String(error.message).split('\n')[0])
  }

  // ---- 5. 私人與共享交易 ----
  if (ledgerA && walletA) {
    try {
      await db.query(
        `insert into transactions
           (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, base_amount_minor,
            occurred_on, payer_user_id, attribution, split_ratio, visibility_scope)
         values ($1, $2, $3, 'expense', 5000, 'HKD', 5000, current_date, $4, 'self', 0.5, 'personal')`,
        [coupleId, ledgerA, walletA, USER_A],
      )
      await db.query(
        `insert into transactions
           (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, base_amount_minor,
            occurred_on, payer_user_id, attribution, split_ratio, visibility_scope)
         values ($1, $2, $3, 'expense', 20000, 'HKD', 20000, current_date, $4, 'shared', 0.5, 'couple')`,
        [coupleId, ledgerA, walletA, USER_A],
      )
      pass('A 可建立私人與共享交易各一筆')
    } catch (error) {
      fail('A 可建立私人與共享交易', String(error.message).split('\n')[0])
    }
  }

  // ---- 6. 核心：S10 可見性 ----
  await asUser(db, USER_A)
  const aRows = await db.query(`select count(*)::int as n from transactions`)
  assert('A 看到 2 筆交易（自己的私人 + 共享）', aRows.rows[0].n === 2, `實際 ${aRows.rows[0].n} 筆`)

  await asUser(db, USER_B)
  const bRows = await db.query(`select count(*)::int as n from transactions`)
  assert(
    'S10：B 只看到共享交易（看不到 A 的私人交易）',
    bRows.rows[0].n === 1,
    `B 看到 ${bRows.rows[0].n} 筆，預期 1 筆`,
  )

  const bLedgers = await db.query(`select count(*)::int as n from ledgers`)
  assert('B 看不到 A 的個人帳本', bLedgers.rows[0].n === 0, `B 看到 ${bLedgers.rows[0].n} 個帳本`)

  // ---- 7. 偽造付款人 ----
  if (ledgerA && walletA) {
    const forged = await expectError(
      db,
      `insert into transactions
         (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, base_amount_minor,
          occurred_on, payer_user_id, attribution, split_ratio, visibility_scope)
       values ($1, $2, $3, 'expense', 100, 'HKD', 100, current_date, $4, 'shared', 0.5, 'couple')`,
      [coupleId, ledgerA, walletA, USER_A],
    )
    assert('B 不能以 A 為付款人寫入交易', Boolean(forged), '竟然寫入成功')
  }

  // ---- 8. 觸發器：visibility_scope 與帳本種類一致 ----
  await asUser(db, USER_A)
  const tripLedger = await db.query(
    `insert into ledgers (couple_id, kind, owner_user_id, name) values ($1, 'trip', null, '測試旅行') returning id`,
    [coupleId],
  )
  const tripId = tripLedger.rows[0]?.id
  const tripWallet = await db.query(
    `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
     values ($1, $2, $3, '旅行錢包', 'cash', 'JPY') returning id`,
    [coupleId, tripId, USER_A],
  )
  const badScope = await expectError(
    db,
    `insert into transactions
       (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, base_amount_minor,
        occurred_on, payer_user_id, attribution, split_ratio, visibility_scope)
     values ($1, $2, $3, 'expense', 1000, 'JPY', 5000, current_date, $4, 'self', 0.5, 'personal')`,
    [coupleId, tripId, tripWallet.rows[0].id, USER_A],
  )
  assert('旅行帳本不可寫入 personal 交易（觸發器）', Boolean(badScope), '竟然寫入成功')

  const goodTrip = await expectError(
    db,
    `insert into transactions
       (couple_id, ledger_id, wallet_id, kind, amount_minor, currency, base_amount_minor,
        occurred_on, payer_user_id, attribution, split_ratio, visibility_scope)
     values ($1, $2, $3, 'expense', 1000, 'JPY', 5000, current_date, $4, 'shared', 0.5, 'couple')`,
    [coupleId, tripId, tripWallet.rows[0].id, USER_A],
  )
  assert('旅行帳本可寫入 couple 交易', goodTrip === null, `寫入失敗：${goodTrip}`)

  // ---- 9. 兩人都看得到旅行帳本 ----
  await asUser(db, USER_B)
  const bTrip = await db.query(`select count(*)::int as n from ledgers where kind = 'trip'`)
  assert('B 看得到旅行帳本', bTrip.rows[0].n === 1, `B 看到 ${bTrip.rows[0].n} 個旅行帳本`)

  await asOwner(db)
  report()
  process.exit(failures === 0 ? 0 : 1)
}

function report() {
  console.log(results.join('\n'))
  console.log('')
  console.log(failures === 0 ? `全部通過（${results.length} 項）` : `失敗 ${failures} 項 / 共 ${results.length} 項`)
}

main().catch((error) => {
  console.error('驗證腳本本身出錯：', error)
  process.exit(1)
})
