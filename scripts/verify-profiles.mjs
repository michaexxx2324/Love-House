/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 0011 的顯示名稱表與 RLS：
 * member_profiles 建表、約束、只有自己能寫、兩人可互讀、樂觀鎖觸發器。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、觸發器漏掛都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：
 * - PGlite 不是 Supabase；驗證的是 SQL 語法與政策邏輯。
 * - 不包含 src/data/repos/profiles.ts 的 TypeScript（upsert 寫法）。
 * - 名稱格式規則（trim、上限）在 src/lib/people.test.ts；SQL 的 check 是第二道牆。
 *
 * 用法：node scripts/verify-profiles.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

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
  'supabase/migrations/0011_member_profiles.sql',
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_D = '44444444-4444-4444-8444-444444444444'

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

const UPSERT_SQL = `insert into member_profiles (user_id, couple_id, display_name)
  values ($1, $2, $3)
  on conflict (user_id) do update set display_name = excluded.display_name
  returning user_id, display_name, version`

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
  assert('表存在：member_profiles', tableNames.includes('member_profiles'), '找不到表')

  const columns = await db.query(
    `select column_name, data_type, is_nullable
       from information_schema.columns
      where table_schema = 'public' and table_name = 'member_profiles'`,
  )
  const columnMap = new Map(columns.rows.map((row) => [row.column_name, row]))
  const expected = ['user_id', 'couple_id', 'display_name', 'version', 'created_at', 'updated_at']
  assert(
    'member_profiles 有 6 個契約欄位',
    expected.every((name) => columnMap.has(name)),
    `缺少：${expected.filter((name) => !columnMap.has(name)).join(', ')}`,
  )

  const pk = await db.query(
    `select a.attname as column_name
       from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = 'public.member_profiles'::regclass
        and i.indisprimary`,
  )
  assert(
    'user_id 是 primary key',
    pk.rows.length === 1 && pk.rows[0].column_name === 'user_id',
    pk.rows.map((row) => row.column_name).join(', '),
  )

  const rls = await db.query(
    `select relrowsecurity from pg_class where relname = 'member_profiles'`,
  )
  assert(
    'member_profiles 已啟用 RLS',
    rls.rows[0]?.relrowsecurity === true,
    `relrowsecurity=${rls.rows[0]?.relrowsecurity}`,
  )

  const policies = await db.query(
    `select policyname, cmd from pg_policies
      where schemaname = 'public' and tablename = 'member_profiles'
      order by policyname`,
  )
  assert(
    '有 select／insert／update 三條政策，且刻意沒有 delete',
    policies.rows.length === 3 &&
      policies.rows.some((row) => row.cmd === 'SELECT') &&
      policies.rows.some((row) => row.cmd === 'INSERT') &&
      policies.rows.some((row) => row.cmd === 'UPDATE') &&
      !policies.rows.some((row) => row.cmd === 'DELETE'),
    policies.rows.map((row) => `${row.policyname}:${row.cmd}`).join(', '),
  )

  const triggers = await db.query(
    `select tgname from pg_trigger
      where tgrelid = 'public.member_profiles'::regclass and not tgisinternal`,
  )
  assert(
    '有 member_profiles_bump_version 觸發器',
    triggers.rows.some((row) => row.tgname === 'member_profiles_bump_version'),
    triggers.rows.map((row) => row.tgname).join(', '),
  )

  const fk = await db.query(
    `select confdeltype from pg_constraint where conname = 'member_profiles_couple_id_fkey'`,
  )
  assert(
    'couple_id FK 為 on delete cascade',
    fk.rows.length === 1 && fk.rows[0].confdeltype === 'c',
    `confdeltype=${fk.rows[0]?.confdeltype}`,
  )

  const indexes = await db.query(
    `select indexname from pg_indexes
      where schemaname = 'public' and tablename = 'member_profiles'`,
  )
  assert(
    '有 couple_id 索引',
    indexes.rows.some((row) => row.indexname === 'member_profiles_couple_idx'),
    indexes.rows.map((row) => row.indexname).join(', '),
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
  const emptyName = await expectError(db, UPSERT_SQL, [USER_A, couple1, '   '])
  assert('空白名稱被 check 約束拒絕', Boolean(emptyName), '竟然接受空白名稱')

  const longName = await expectError(db, UPSERT_SQL, [USER_A, couple1, '字'.repeat(21)])
  assert('21 字名稱被拒絕', Boolean(longName), '竟然接受 21 字')

  const maxName = await db.query(UPSERT_SQL, [USER_A, couple1, '字'.repeat(20)])
  assert('20 字名稱可過', maxName.rows.length === 1, '20 字被拒絕')

  // ---- 建立與讀取 ----
  const nameA = (await db.query(UPSERT_SQL, [USER_A, couple1, 'Michael'])).rows[0]
  assert(
    'A 可建立自己的名稱',
    Boolean(nameA) && nameA.display_name === 'Michael',
    `display_name=${nameA?.display_name}`,
  )

  const fakeUser = await expectError(db, UPSERT_SQL, [USER_B, couple1, '假冒 B'])
  assert('不可建立別人的名稱（user_id 必須是本人）', Boolean(fakeUser), '竟然可以替別人建立')

  const otherCouple = await expectError(db, UPSERT_SQL, [USER_A, couple2, '搬去別對'])
  assert('不可寫入別的 couple', Boolean(otherCouple), '竟然寫入 couple2')

  await asUser(db, USER_B)
  const nameB = (await db.query(UPSERT_SQL, [USER_B, couple1, 'Vivian'])).rows[0]
  assert('B 可建立自己的名稱', Boolean(nameB), '建立失敗')

  const bSees = await db.query(`select display_name from member_profiles order by display_name`)
  assert(
    'B 讀得到兩人的名稱（Q26 共享）',
    bSees.rows.length === 2 &&
      bSees.rows.some((row) => row.display_name === 'Michael') &&
      bSees.rows.some((row) => row.display_name === 'Vivian'),
    bSees.rows.map((row) => row.display_name).join(', '),
  )

  await asUser(db, USER_C)
  const cSees = await db.query(`select count(*)::int as n from member_profiles`)
  assert('C（另一對）看不到任何名稱', cSees.rows[0].n === 0, `C 看到 ${cSees.rows[0].n} 筆`)

  // ---- 更新與樂觀鎖 ----
  await asUser(db, USER_A)
  const beforeRename = await db.query(
    `select version from member_profiles where user_id = $1`,
    [USER_A],
  )
  const rename = await db.query(
    `update member_profiles set display_name = 'Michael C' where user_id = $1
       returning display_name, version`,
    [USER_A],
  )
  assert(
    'A 可改自己的名稱，version 由觸發器遞增',
    rename.rows.length === 1 &&
      rename.rows[0].display_name === 'Michael C' &&
      rename.rows[0].version === beforeRename.rows[0].version + 1,
    `before=${beforeRename.rows[0]?.version}, after=${rename.rows[0]?.version}`,
  )

  await asUser(db, USER_B)
  const stealName = await db.query(
    `update member_profiles set display_name = 'B 偷改' where user_id = $1 returning user_id`,
    [USER_A],
  )
  assert('B 改不到 A 的名稱', stealName.rows.length === 0, `改了 ${stealName.rows.length} 列`)

  const moveCouple = await expectError(
    db,
    `update member_profiles set couple_id = $2 where user_id = $1 returning user_id`,
    [USER_B, couple2],
  )
  assert('不可把自己的名稱搬到別的 couple', Boolean(moveCouple), '竟然搬得成')

  // ---- upsert 路徑（repo 的寫法）----
  await asUser(db, USER_A)
  const upsertUpdate = await db.query(UPSERT_SQL, [USER_A, couple1, 'Michael 2'])
  assert(
    'upsert 走 update 路徑也能改名（repo 的寫法）',
    upsertUpdate.rows[0]?.display_name === 'Michael 2',
    `display_name=${upsertUpdate.rows[0]?.display_name}`,
  )

  // ---- 沒有 delete 政策 ----
  const deleted = await db.query(`delete from member_profiles where user_id = $1 returning user_id`, [
    USER_A,
  ])
  assert('沒有 delete 政策：刪除影響 0 列', deleted.rows.length === 0, `刪了 ${deleted.rows.length} 列`)

  const stillThere = await db.query(`select count(*)::int as n from member_profiles where user_id = $1`, [
    USER_A,
  ])
  assert('名稱仍在（刪不掉）', stillThere.rows[0].n === 1, `剩 ${stillThere.rows[0].n} 筆`)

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
