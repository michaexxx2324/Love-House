/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 M4.3 的 0010 遷移與 RLS：
 * period_logs／intimacy_logs 兩張表、兩人共享、owner 邊界、樂觀鎖、軟刪除。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、觸發器漏掛都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：
 * - PGlite 不是 Supabase。驗證的是 SQL 語法與政策邏輯，
 *   不等於「已在真實 Supabase 上驗證」。
 * - 這裡不包含 src/data/repos/periods.ts／intimacy.ts 的 TypeScript。
 * - 週期預測、易孕期、跨月／閏年由 src/features/life/periodMath.test.ts 驗證。
 * - 「日期不可晚於今天」是**應用層**規則（periodMath／privateLogValidation），
 *   資料庫刻意不寫 check（見 0010 G2 與本檔的對應測試）。
 *
 * 用法：node scripts/verify-period-intimacy.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// PGlite 0.6.1 在 Node 23.10 上，內部非同步載入 wasm/data 會間歇性卡死。
// 解法：CJS 入口 + 自行 compile WASM + 明確傳 wasmModule / fsBundle。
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
  'supabase/migrations/0010_life_period_intimacy.sql',
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_D = '44444444-4444-4444-8444-444444444444'

const TODAY = '2026-12-04'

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
  assert(
    '表存在：period_logs 與 intimacy_logs',
    tableNames.includes('period_logs') && tableNames.includes('intimacy_logs'),
    '找不到其中一張表',
  )

  const columnsOf = async (table) =>
    new Map(
      (
        await db.query(
          `select column_name, data_type, is_nullable, column_default
             from information_schema.columns
            where table_schema = 'public' and table_name = $1`,
          [table],
        )
      ).rows.map((row) => [row.column_name, row]),
    )

  const periodColumns = await columnsOf('period_logs')
  const periodExpected = [
    'id',
    'couple_id',
    'owner_id',
    'started_on',
    'note',
    'version',
    'deleted_at',
    'created_at',
    'updated_at',
  ]
  assert(
    'period_logs 有 9 個契約欄位',
    periodExpected.every((name) => periodColumns.has(name)),
    `缺少：${periodExpected.filter((name) => !periodColumns.has(name)).join(', ')}`,
  )
  assert(
    'started_on 是 date 且不可為 null',
    periodColumns.get('started_on')?.data_type === 'date' &&
      periodColumns.get('started_on')?.is_nullable === 'NO',
    `type=${periodColumns.get('started_on')?.data_type}, nullable=${periodColumns.get('started_on')?.is_nullable}`,
  )

  const intimacyColumns = await columnsOf('intimacy_logs')
  const intimacyExpected = [
    'id',
    'couple_id',
    'owner_id',
    'occurred_on',
    'mood',
    'note',
    'version',
    'deleted_at',
    'created_at',
    'updated_at',
  ]
  assert(
    'intimacy_logs 有 10 個契約欄位',
    intimacyExpected.every((name) => intimacyColumns.has(name)),
    `缺少：${intimacyExpected.filter((name) => !intimacyColumns.has(name)).join(', ')}`,
  )
  assert(
    'occurred_on 是 date、mood 可為 null 的文字',
    intimacyColumns.get('occurred_on')?.data_type === 'date' &&
      intimacyColumns.get('occurred_on')?.is_nullable === 'NO' &&
      intimacyColumns.get('mood')?.is_nullable === 'YES',
    `occurred_on=${intimacyColumns.get('occurred_on')?.data_type}, mood nullable=${intimacyColumns.get('mood')?.is_nullable}`,
  )

  for (const table of ['period_logs', 'intimacy_logs']) {
    const rls = await db.query(
      `select relname from pg_class where relrowsecurity = true and relname = $1`,
      [table],
    )
    assert(`${table} 已啟用 RLS`, rls.rows.length === 1, 'relrowsecurity 不是 true')

    const policies = await db.query(
      `select policyname from pg_policies
        where schemaname = 'public' and tablename = $1
        order by policyname`,
      [table],
    )
    assert(
      `${table} 有 select/insert/update/delete 四條政策`,
      policies.rows.length === 4 &&
        policies.rows.every(
          (row) => row.policyname.startsWith(`${table}_`) && row.policyname.endsWith('_couple'),
        ),
      policies.rows.map((row) => row.policyname).join(', '),
    )

    const triggers = await db.query(
      `select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal`,
      [`public.${table}`],
    )
    assert(
      `${table} 有版本觸發器`,
      triggers.rows.some((row) => row.tgname === `${table}_bump_version`),
      triggers.rows.map((row) => row.tgname).join(', '),
    )

    const fk = await db.query(
      `select confdeltype from pg_constraint where conname = $1`,
      [`${table}_couple_id_fkey`],
    )
    assert(
      `${table}.couple_id FK 為 on delete cascade`,
      fk.rows.length === 1 && fk.rows[0].confdeltype === 'c',
      `confdeltype=${fk.rows[0]?.confdeltype}`,
    )
  }

  const indexes = await db.query(
    `select indexname, indexdef from pg_indexes
      where schemaname = 'public' and tablename in ('period_logs', 'intimacy_logs')`,
  )
  const indexMap = new Map(indexes.rows.map((row) => [row.indexname, row.indexdef]))
  assert(
    'period_logs 有 (started_on desc) 部分索引',
    String(indexMap.get('period_logs_couple_started_idx') ?? '')
      .toLowerCase()
      .includes('where (deleted_at is null)'),
    indexMap.get('period_logs_couple_started_idx') ?? '找不到索引',
  )
  assert(
    'intimacy_logs 有 (occurred_on desc) 部分索引',
    String(indexMap.get('intimacy_logs_couple_occurred_idx') ?? '')
      .toLowerCase()
      .includes('where (deleted_at is null)'),
    indexMap.get('intimacy_logs_couple_occurred_idx') ?? '找不到索引',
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

  // ---- period_logs ----
  await asUser(db, USER_A)
  const periodInsert = `insert into period_logs (couple_id, owner_id, started_on, note)
    values ($1, $2, $3, $4) returning id, version`

  const period1 = (
    await db.query(periodInsert, [couple1, USER_A, TODAY, '第一天'])
  ).rows[0]
  assert('A 可建立經期記錄', Boolean(period1) && period1.version === 1, `version=${period1?.version}`)

  const longNote = await expectError(db, periodInsert, [
    couple1,
    USER_A,
    '2026-11-01',
    '字'.repeat(2001),
  ])
  assert('經期備註 2001 字被拒絕', Boolean(longNote), '竟然接受 2001 字')

  const otherCouplePeriod = await expectError(db, periodInsert, [
    couple2,
    USER_A,
    '2026-11-01',
    null,
  ])
  assert('不可寫入別的 couple（period_logs）', Boolean(otherCouplePeriod), '竟然寫入 couple2')

  const fakeOwnerPeriod = await expectError(db, periodInsert, [
    couple1,
    USER_B,
    '2026-11-01',
    null,
  ])
  assert('period_logs owner_id 必須是本人', Boolean(fakeOwnerPeriod), '竟然冒用對方身分')

  // 資料庫不擋未來日期（應用層驗證）；誠實測試這個取捨。
  const futurePeriod = await db.query(periodInsert, [couple1, USER_A, '2027-01-01', null])
  assert(
    '資料庫允許未來日期（未來由應用層擋，0010 G2）',
    futurePeriod.rows.length === 1,
    '資料庫竟然擋了',
  )

  await asUser(db, USER_B)
  const bPeriods = await db.query(`select count(*)::int as n from period_logs`)
  assert('B 看得到 A 的經期記錄（共享）', bPeriods.rows[0].n >= 2, `B 看到 ${bPeriods.rows[0].n} 筆`)

  await asUser(db, USER_C)
  const cPeriods = await db.query(`select count(*)::int as n from period_logs`)
  assert('C（另一對）看不到經期記錄', cPeriods.rows[0].n === 0, `C 看到 ${cPeriods.rows[0].n} 筆`)

  const cUpdatePeriod = await db.query(
    `update period_logs set note = 'C 偷改' where id = $1 returning id`,
    [period1.id],
  )
  assert('C 改不到別對的經期記錄', cUpdatePeriod.rows.length === 0, '竟然改得到')

  const cDeletePeriod = await db.query(`delete from period_logs where id = $1 returning id`, [
    period1.id,
  ])
  assert('C 刪不掉別對的經期記錄', cDeletePeriod.rows.length === 0, '竟然刪得到')

  await asUser(db, USER_B)
  const bUpdatePeriod = await db.query(
    `update period_logs set note = 'B 補備註' where id = $1 returning id, version`,
    [period1.id],
  )
  assert(
    'B 可修改 A 的經期記錄（共享編輯）且 version 1 → 2',
    bUpdatePeriod.rows.length === 1 && bUpdatePeriod.rows[0].version === 2,
    `rows=${bUpdatePeriod.rows.length}, version=${bUpdatePeriod.rows[0]?.version}`,
  )

  const stalePeriod = await db.query(
    `update period_logs set note = '舊版本' where id = $1 and version = 1 returning id`,
    [period1.id],
  )
  assert('樂觀鎖：帶舊 version 的更新影響 0 列', stalePeriod.rows.length === 0, '竟然改得到')

  const movePeriod = await expectError(
    db,
    `update period_logs set couple_id = $2 where id = $1 returning id`,
    [period1.id, couple2],
  )
  assert('不可把經期記錄搬到別的 couple（with check）', Boolean(movePeriod), '竟然搬得成')

  await asUser(db, USER_A)
  const softDeletePeriod = await db.query(
    `update period_logs set deleted_at = now() where id = $1 returning id`,
    [period1.id],
  )
  assert('A 可軟刪除經期記錄', softDeletePeriod.rows.length === 1, '刪不到')

  const periodListFiltered = await db.query(
    `select count(*)::int as n from period_logs where deleted_at is null`,
  )
  assert(
    '應用層過濾後清單剩 1 筆（未來那筆）',
    periodListFiltered.rows[0].n === 1,
    `剩 ${periodListFiltered.rows[0].n} 筆`,
  )

  // 同一天可以重複（0010 G3 已記錄）
  await db.query(periodInsert, [couple1, USER_A, '2026-10-01', null])
  const duplicateSameDay = await db.query(periodInsert, [couple1, USER_A, '2026-10-01', 'again'])
  assert(
    '同一天可重複記錄（0010 G3，預測時去重）',
    duplicateSameDay.rows.length === 1,
    '竟然被唯一約束擋住',
  )

  // ---- intimacy_logs ----
  const intimacyInsert = `insert into intimacy_logs (couple_id, owner_id, occurred_on, mood, note)
    values ($1, $2, $3, $4, $5) returning id, version`

  await asUser(db, USER_A)
  const intimacy1 = (
    await db.query(intimacyInsert, [couple1, USER_A, TODAY, '甜蜜', '很好'])
  ).rows[0]
  assert(
    'A 可建立親密記錄（含心情）',
    Boolean(intimacy1) && intimacy1.version === 1,
    `version=${intimacy1?.version}`,
  )

  const noMood = await db.query(intimacyInsert, [couple1, USER_A, '2026-12-01', null, null])
  assert('心情與備註都可為 null', noMood.rows.length === 1, '竟然不接受 null')

  const longMood = await expectError(db, intimacyInsert, [
    couple1,
    USER_A,
    '2026-12-02',
    '字'.repeat(21),
    null,
  ])
  assert('心情超過 20 字被拒絕', Boolean(longMood), '竟然接受 21 字')

  const emptyMood = await expectError(db, intimacyInsert, [
    couple1,
    USER_A,
    '2026-12-02',
    '',
    null,
  ])
  assert('空字串心情被拒絕', Boolean(emptyMood), '竟然接受空字串')

  const longIntimacyNote = await expectError(db, intimacyInsert, [
    couple1,
    USER_A,
    '2026-12-02',
    null,
    '字'.repeat(2001),
  ])
  assert('親密備註 2001 字被拒絕', Boolean(longIntimacyNote), '竟然接受 2001 字')

  await asUser(db, USER_B)
  const bIntimacy = await db.query(`select count(*)::int as n from intimacy_logs`)
  assert('B 看得到親密記錄（共享）', bIntimacy.rows[0].n >= 2, `B 看到 ${bIntimacy.rows[0].n} 筆`)

  const bUpdateIntimacy = await db.query(
    `update intimacy_logs set mood = '開心' where id = $1 returning id, version`,
    [intimacy1.id],
  )
  assert(
    'B 可修改共享親密記錄且 version 1 → 2',
    bUpdateIntimacy.rows.length === 1 && bUpdateIntimacy.rows[0].version === 2,
    `version=${bUpdateIntimacy.rows[0]?.version}`,
  )

  const staleIntimacy = await db.query(
    `update intimacy_logs set note = '舊版本' where id = $1 and version = 1 returning id`,
    [intimacy1.id],
  )
  assert('樂觀鎖：親密記錄帶舊 version 影響 0 列', staleIntimacy.rows.length === 0, '竟然改得到')

  await asUser(db, USER_C)
  const cIntimacy = await db.query(`select count(*)::int as n from intimacy_logs`)
  assert('C（另一對）看不到親密記錄', cIntimacy.rows[0].n === 0, `C 看到 ${cIntimacy.rows[0].n} 筆`)

  const cDeleteIntimacy = await db.query(`delete from intimacy_logs where id = $1 returning id`, [
    intimacy1.id,
  ])
  assert('C 刪不掉別對的親密記錄', cDeleteIntimacy.rows.length === 0, '竟然刪得到')

  await asUser(db, USER_A)
  const softDeleteIntimacy = await db.query(
    `update intimacy_logs set deleted_at = now() where id = $1 returning id`,
    [intimacy1.id],
  )
  assert('A 可軟刪除親密記錄', softDeleteIntimacy.rows.length === 1, '刪不到')

  const intimacyListFiltered = await db.query(
    `select count(*)::int as n from intimacy_logs where deleted_at is null`,
  )
  assert(
    '應用層過濾後親密清單剩 1 筆',
    intimacyListFiltered.rows[0].n === 1,
    `剩 ${intimacyListFiltered.rows[0].n} 筆`,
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
