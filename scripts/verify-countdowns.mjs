/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 M4.2 的 0009 遷移與 RLS：
 * countdowns 表、兩人共享、owner 邊界、樂觀鎖觸發器、軟刪除。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、觸發器漏掛都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：
 * - PGlite 不是 Supabase。驗證的是 SQL 語法與政策邏輯，
 *   不等於「已在真實 Supabase 上驗證」。
 * - 這裡不包含 src/data/repos/countdowns.ts 的 TypeScript。
 * - 「下一次是哪一天、還有幾天」（每年重複、2月29日、跨年）由
 *   src/features/life/countdownMath.test.ts 驗證，不在這支。
 *
 * 用法：node scripts/verify-countdowns.mjs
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
  'supabase/migrations/0008_life.sql',
  'supabase/migrations/0009_life_countdowns.sql',
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_D = '44444444-4444-4444-8444-444444444444'

const TARGET = '2026-12-25'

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

const INSERT_SQL = `insert into countdowns
  (couple_id, owner_id, title, notes, target_on, repeats_yearly)
  values ($1, $2, $3, $4, $5, $6)
  returning id, version, repeats_yearly`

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
  assert('表存在：countdowns', tableNames.includes('countdowns'), '找不到 countdowns')

  const columns = await db.query(
    `select column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public' and table_name = 'countdowns'
      order by column_name`,
  )
  const columnMap = new Map(columns.rows.map((row) => [row.column_name, row]))
  const expectedColumns = [
    'id',
    'couple_id',
    'owner_id',
    'title',
    'notes',
    'target_on',
    'repeats_yearly',
    'version',
    'deleted_at',
    'created_at',
    'updated_at',
  ]
  const missingColumns = expectedColumns.filter((name) => !columnMap.has(name))
  assert(
    'countdowns 有 11 個契約欄位',
    missingColumns.length === 0,
    `缺少：${missingColumns.join(', ')}`,
  )

  assert(
    'target_on 是 date 且不可為 null',
    columnMap.get('target_on')?.data_type === 'date' &&
      columnMap.get('target_on')?.is_nullable === 'NO',
    `type=${columnMap.get('target_on')?.data_type}, nullable=${columnMap.get('target_on')?.is_nullable}`,
  )
  assert(
    'repeats_yearly 是 boolean、not null、預設 false',
    columnMap.get('repeats_yearly')?.data_type === 'boolean' &&
      columnMap.get('repeats_yearly')?.is_nullable === 'NO' &&
      String(columnMap.get('repeats_yearly')?.column_default).includes('false'),
    `type=${columnMap.get('repeats_yearly')?.data_type}, nullable=${columnMap.get('repeats_yearly')?.is_nullable}, default=${columnMap.get('repeats_yearly')?.column_default}`,
  )
  assert(
    'version not null 且預設 1',
    columnMap.get('version')?.is_nullable === 'NO' &&
      String(columnMap.get('version')?.column_default).includes('1'),
    `default=${columnMap.get('version')?.column_default}`,
  )

  const rls = await db.query(
    `select relname from pg_class where relrowsecurity = true and relname = 'countdowns'`,
  )
  assert('countdowns 已啟用 RLS', rls.rows.length === 1, 'relrowsecurity 不是 true')

  const policies = await db.query(
    `select policyname from pg_policies
      where schemaname = 'public' and tablename = 'countdowns'
      order by policyname`,
  )
  const policyNames = policies.rows.map((row) => row.policyname)
  assert(
    'countdowns 有 select/insert/update/delete 四條政策',
    policyNames.length === 4,
    `只有 ${policyNames.length} 條：${policyNames.join(', ')}`,
  )
  assert(
    '政策名稱符合 0009（countdowns_*_couple）',
    policyNames.every((name) => name.startsWith('countdowns_') && name.endsWith('_couple')),
    policyNames.join(', '),
  )

  const indexes = await db.query(
    `select indexname, indexdef from pg_indexes
      where schemaname = 'public' and tablename = 'countdowns' order by indexname`,
  )
  const targetIndex = indexes.rows.find((row) => row.indexname === 'countdowns_couple_target_idx')
  assert('有 (couple_id, target_on) 部分索引', Boolean(targetIndex), '找不到索引')
  assert(
    '索引只涵蓋未刪除的列',
    (targetIndex?.indexdef ?? '').toLowerCase().includes('where (deleted_at is null)'),
    targetIndex?.indexdef ?? '找不到索引',
  )

  const fk = await db.query(
    `select confdeltype from pg_constraint where conname = 'countdowns_couple_id_fkey'`,
  )
  assert(
    'couple_id FK 為 on delete cascade',
    fk.rows.length === 1 && fk.rows[0].confdeltype === 'c',
    `confdeltype=${fk.rows[0]?.confdeltype}`,
  )

  const triggers = await db.query(
    `select tgname from pg_trigger
      where tgrelid = 'public.countdowns'::regclass and not tgisinternal`,
  )
  assert(
    '有 countdowns_bump_version 觸發器',
    triggers.rows.some((row) => row.tgname === 'countdowns_bump_version'),
    triggers.rows.map((row) => row.tgname).join(', '),
  )

  // ---- 配對 ----
  await asUser(db, USER_A)
  const inviteA = (await db.query(`select app_create_couple() as code`)).rows[0].code
  await asUser(db, USER_B)
  const couple1 = (await db.query(`select app_join_couple($1) as id`, [inviteA])).rows[0].id

  await asUser(db, USER_C)
  const inviteC = (await db.query(`select app_create_couple() as code`)).rows[0].code
  await asUser(db, USER_D)
  const couple2 = (await db.query(`select app_join_couple($1) as id`, [inviteC])).rows[0].id
  assert('A/B 與 C/D 兩對配對成功', Boolean(couple1) && Boolean(couple2), 'couple id 為空')

  // ---- 約束 ----
  await asUser(db, USER_A)
  const emptyTitle = await expectError(db, INSERT_SQL, [couple1, USER_A, '', null, TARGET, false])
  assert('名稱空白被拒絕（check 約束）', Boolean(emptyTitle), '竟然接受空白名稱')

  const longTitle = await expectError(db, INSERT_SQL, [
    couple1,
    USER_A,
    '字'.repeat(201),
    null,
    TARGET,
    false,
  ])
  assert('名稱 201 字被拒絕', Boolean(longTitle), '竟然接受 201 字')

  const maxTitle = await db.query(INSERT_SQL, [
    couple1,
    USER_A,
    '字'.repeat(200),
    null,
    TARGET,
    false,
  ])
  assert('名稱 200 字可過', maxTitle.rows.length === 1, '200 字被拒絕')

  const longNotes = await expectError(db, INSERT_SQL, [
    couple1,
    USER_A,
    '備註太長',
    '字'.repeat(2001),
    TARGET,
    false,
  ])
  assert('備註 2001 字被拒絕', Boolean(longNotes), '竟然接受 2001 字')

  const noTarget = await expectError(
    db,
    `insert into countdowns (couple_id, owner_id, title) values ($1, $2, '沒有日期')`,
    [couple1, USER_A],
  )
  assert('target_on 必填', Boolean(noTarget), '竟然允許沒有目標日')

  const badDate = await expectError(db, INSERT_SQL, [
    couple1,
    USER_A,
    '不存在的日期',
    null,
    '2026-02-30',
    false,
  ])
  assert('不存在的日期被拒絕', Boolean(badDate), '竟然接受 2026-02-30')

  // ---- 建立與預設值 ----
  const anniversary = (
    await db.query(INSERT_SQL, [couple1, USER_A, '交往紀念日', '在一起的那天', '2020-05-20', true])
  ).rows[0]
  assert(
    'A 可建立每年重複的倒數',
    Boolean(anniversary) && anniversary.repeats_yearly === true,
    `repeats=${anniversary?.repeats_yearly}`,
  )

  const trip = (
    await db.query(
      `insert into countdowns (couple_id, owner_id, title, target_on)
       values ($1, $2, '日本旅行', $3) returning id, version, repeats_yearly`,
      [couple1, USER_A, '2026-12-25'],
    )
  ).rows[0]
  assert(
    '未指定 repeats_yearly 時預設 false',
    trip.repeats_yearly === false && trip.version === 1,
    `repeats=${trip.repeats_yearly}, version=${trip.version}`,
  )

  const otherCouple = await expectError(db, INSERT_SQL, [
    couple2,
    USER_A,
    '寫進別人的 couple',
    null,
    TARGET,
    false,
  ])
  assert('不可寫入別的 couple', Boolean(otherCouple), '竟然寫入 couple2')

  const fakeOwner = await expectError(db, INSERT_SQL, [
    couple1,
    USER_B,
    '冒用 B 的身分',
    null,
    TARGET,
    false,
  ])
  assert('owner_id 必須是本人', Boolean(fakeOwner), '竟然可以冒用對方身分')

  // ---- 可見性（兩人共享）----
  await asUser(db, USER_B)
  const bVisible = await db.query(`select title from countdowns order by title`)
  const bTitles = bVisible.rows.map((row) => row.title)
  assert(
    'B 看得到 A 建立的倒數（生活兩人共享）',
    bTitles.includes('交往紀念日') && bTitles.includes('日本旅行'),
    `B 看到：${bTitles.join(', ')}`,
  )

  await asUser(db, USER_C)
  const cVisible = await db.query(`select count(*)::int as n from countdowns`)
  assert('C（另一對）看不到任何倒數', cVisible.rows[0].n === 0, `C 看到 ${cVisible.rows[0].n} 筆`)

  const cUpdate = await db.query(`update countdowns set title = 'C 偷改' where id = $1 returning id`, [
    anniversary.id,
  ])
  assert('C 改不到別對的倒數', cUpdate.rows.length === 0, `改了 ${cUpdate.rows.length} 列`)

  const cDelete = await db.query(`delete from countdowns where id = $1 returning id`, [
    anniversary.id,
  ])
  assert('C 刪不掉別對的倒數', cDelete.rows.length === 0, `刪了 ${cDelete.rows.length} 列`)

  // ---- 共享編輯與版本 ----
  await asUser(db, USER_B)
  const bUpdate = await db.query(
    `update countdowns set title = '我們的紀念日', target_on = '2020-05-21' where id = $1
       returning id, version`,
    [anniversary.id],
  )
  assert('B 可修改 A 建立的倒數（共享編輯）', bUpdate.rows.length === 1, '改不到')
  assert(
    'update 觸發器把 version 1 → 2',
    bUpdate.rows[0]?.version === 2,
    `version=${bUpdate.rows[0]?.version}`,
  )

  const staleUpdate = await db.query(
    `update countdowns set title = '舊版本' where id = $1 and version = 1 returning id`,
    [anniversary.id],
  )
  assert(
    '樂觀鎖：帶舊 version 的更新影響 0 列',
    staleUpdate.rows.length === 0,
    `影響 ${staleUpdate.rows.length} 列`,
  )

  const moveCouple = await expectError(
    db,
    `update countdowns set couple_id = $2 where id = $1 returning id`,
    [anniversary.id, couple2],
  )
  assert('不可把倒數搬到別的 couple（with check）', Boolean(moveCouple), '竟然搬得成')

  // ---- 軟刪除（§7.1）----
  await asUser(db, USER_A)
  const softDelete = await db.query(
    `update countdowns set deleted_at = now() where id = $1 returning id`,
    [trip.id],
  )
  assert('A 可軟刪除倒數', softDelete.rows.length === 1, `影響 ${softDelete.rows.length} 列`)

  const stillVisible = await db.query(`select count(*)::int as n from countdowns where id = $1`, [
    trip.id,
  ])
  assert(
    'RLS 不過濾 deleted_at（已記錄的取捨 G4）',
    stillVisible.rows[0].n === 1,
    `查詢回傳 ${stillVisible.rows[0].n} 列`,
  )

  const listFiltered = await db.query(
    `select count(*)::int as n from countdowns where deleted_at is null`,
  )
  assert(
    '應用層的 deleted_at is null 過濾有效（清單剩 2 筆）',
    listFiltered.rows[0].n === 2,
    `剩 ${listFiltered.rows[0].n} 筆`,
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
