/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 M2 的 0006 遷移與 RLS。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、FK 漏掉都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：PGlite 不是 Supabase。驗證的是 SQL 語法與政策邏輯，
 * 不等於「已在真實 Supabase 上驗證」。
 *
 * 用法：node scripts/verify-money.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// PGlite 0.6.1 在 Node 23.10 上，內部非同步載入 wasm/data 會間歇性卡死。
// 解法：CJS 入口 + 自行 compile WASM + 明確傳 wasmModule / fsBundle。
// 參照 scripts/verify-attachments.mjs 的相同寫法（Node 23 與 24 都驗過）。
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

  const tables = await db.query(
    `select table_name from information_schema.tables where table_schema = 'public'`,
  )
  const names = tables.rows.map((row) => row.table_name)
  for (const table of ['transfer_groups', 'goals', 'fx_rate_snapshots']) {
    assert(`表存在：${table}`, names.includes(table), `找不到 ${table}`)
  }

  const rls = await db.query(
    `select relname from pg_class where relrowsecurity = true and relname in ('transfer_groups','goals','fx_rate_snapshots')`,
  )
  assert('三張新表都啟用 RLS', rls.rows.length === 3, `只有 ${rls.rows.length} 張啟用`)

  const fk = await db.query(
    `select conname from pg_constraint where conname = 'transactions_transfer_group_fk'`,
  )
  assert('transactions.transfer_group_id 已有 FK', fk.rows.length === 1, '找不到 FK')

  // ---- 配對與帳本 ----
  await asUser(db, USER_A)
  const invite = (await db.query(`select app_create_couple() as code`)).rows[0].code
  await asUser(db, USER_B)
  const coupleId = (await db.query(`select app_join_couple($1) as id`, [invite])).rows[0].id
  assert('A/B 配對成功', Boolean(coupleId), '回傳 couple id 為空')

  await asUser(db, USER_C)
  const third = await expectError(db, `select app_join_couple($1)`, [invite])
  assert('第三人無法加入', Boolean(third), '第三人竟然加入了')

  // ---- A 的個人帳本與兩個錢包 ----
  await asUser(db, USER_A)
  const ledgerA = (
    await db.query(
      `insert into ledgers (couple_id, kind, owner_user_id, name)
       values ($1, 'personal', $2, 'A 本地') returning id`,
      [coupleId, USER_A],
    )
  ).rows[0].id
  const walletA1 = (
    await db.query(
      `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
       values ($1, $2, $3, '現金', 'cash', 'HKD') returning id`,
      [coupleId, ledgerA, USER_A],
    )
  ).rows[0].id
  const walletA2 = (
    await db.query(
      `insert into wallets (couple_id, ledger_id, owner_user_id, name, type, currency)
       values ($1, $2, $3, '銀行', 'bank', 'HKD') returning id`,
      [coupleId, ledgerA, USER_A],
    )
  ).rows[0].id
  pass('A 可建立個人帳本與兩個錢包')

  // ---- 轉帳分組 ----
  const transfer = await expectError(
    db,
    `insert into transfer_groups (couple_id, from_wallet_id, to_wallet_id, amount_minor, occurred_on)
     values ($1, $2, $3, 10000, current_date) returning id`,
    [coupleId, walletA1, walletA2],
  )
  assert('A 可建立轉帳分組（現金 → 銀行）', transfer === null, `失敗：${transfer}`)

  const sameWallet = await expectError(
    db,
    `insert into transfer_groups (couple_id, from_wallet_id, to_wallet_id, amount_minor, occurred_on)
     values ($1, $2, $2, 10000, current_date)`,
    [coupleId, walletA1],
  )
  assert('同一錢包轉自己會被拒絕', Boolean(sameWallet), '竟然允許 from = to')

  const zeroAmount = await expectError(
    db,
    `insert into transfer_groups (couple_id, from_wallet_id, to_wallet_id, amount_minor, occurred_on)
     values ($1, $2, $3, 0, current_date)`,
    [coupleId, walletA1, walletA2],
  )
  assert('金額 0 會被拒絕', Boolean(zeroAmount), '竟然允許 0 元轉帳')

  // ---- B 看不到 A 的個人帳本轉帳 ----
  await asUser(db, USER_B)
  const bTransfers = await db.query(`select count(*)::int as n from transfer_groups`)
  assert('B 看不到 A 的個人轉帳', bTransfers.rows[0].n === 0, `B 看到 ${bTransfers.rows[0].n} 筆`)

  // ---- 存錢目標 ----
  await asUser(db, USER_A)
  const goal = await expectError(
    db,
    `insert into goals (couple_id, ledger_id, owner_user_id, name, target_minor)
     values ($1, $2, $3, '旅行基金', 500000) returning id`,
    [coupleId, ledgerA, USER_A],
  )
  assert('A 可建立存錢目標', goal === null, `失敗：${goal}`)

  const zeroTarget = await expectError(
    db,
    `insert into goals (couple_id, ledger_id, owner_user_id, name, target_minor)
     values ($1, $2, $3, '壞目標', 0)`,
    [coupleId, ledgerA, USER_A],
  )
  assert('目標金額 0 會被拒絕', Boolean(zeroTarget), '竟然允許 0 元目標')

  await asUser(db, USER_B)
  const bGoals = await db.query(`select count(*)::int as n from goals`)
  assert('B 看不到 A 的存錢目標', bGoals.rows[0].n === 0, `B 看到 ${bGoals.rows[0].n} 個`)

  // ---- 匯率快照（couple 共享）----
  await asUser(db, USER_A)
  const fx = await expectError(
    db,
    `insert into fx_rate_snapshots (couple_id, base_currency, quote_currency, rate, source)
     values ($1, 'JPY', 'HKD', 0.0523, 'trip-fixed') returning id`,
    [coupleId],
  )
  assert('A 可寫入匯率快照', fx === null, `失敗：${fx}`)

  await asUser(db, USER_B)
  const bFx = await db.query(`select count(*)::int as n from fx_rate_snapshots`)
  assert('匯率快照兩人共享（B 看得到）', bFx.rows[0].n === 1, `B 看到 ${bFx.rows[0].n} 筆`)

  const badSource = await expectError(
    db,
    `insert into fx_rate_snapshots (couple_id, base_currency, quote_currency, rate, source)
     values ($1, 'USD', 'HKD', 7.8, 'guess')`,
    [coupleId],
  )
  assert('來源只接受 manual / trip-fixed / api', Boolean(badSource), '竟然接受非法來源')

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
