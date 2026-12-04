/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）驗證 M4.1 的 0008 遷移與 RLS：
 * todos 表、指派對象的 couple 邊界、兩人共享編輯、樂觀鎖觸發器。
 *
 * 為什麼要這樣做：SQL 只靠肉眼檢查，政策寫反、觸發器漏掛都不會有人發現。
 * 這裡建立 auth.uid() 的替身與 authenticated 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實）：
 * - PGlite 不是 Supabase。驗證的是 SQL 語法與政策邏輯，
 *   不等於「已在真實 Supabase 上驗證」。
 * - 這裡不包含 src/data/repos/todos.ts 的 TypeScript（那層要 mock supabase client）。
 * - 「指派」在 UI 的分組與排序由 src/features/life/todoGrouping.test.ts 驗證。
 *
 * 用法：node scripts/verify-life.mjs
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
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_D = '44444444-4444-4444-8444-444444444444'
const USER_E = '55555555-5555-4555-8555-555555555555'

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

function insertTodoSql(columns = 'couple_id, owner_id, title, notes, assignee_user_id, due_on') {
  return `insert into todos (${columns}) values ($1, $2, $3, $4, $5, $6) returning id, version, created_at`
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
  assert('表存在：todos', tableNames.includes('todos'), '找不到 todos')

  const columns = await db.query(
    `select column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public' and table_name = 'todos'
      order by column_name`,
  )
  const columnMap = new Map(columns.rows.map((row) => [row.column_name, row]))
  const expectedColumns = [
    'id',
    'couple_id',
    'owner_id',
    'title',
    'notes',
    'assignee_user_id',
    'due_on',
    'done_at',
    'version',
    'deleted_at',
    'created_at',
    'updated_at',
  ]
  const missingColumns = expectedColumns.filter((name) => !columnMap.has(name))
  assert('todos 有 12 個契約欄位', missingColumns.length === 0, `缺少：${missingColumns.join(', ')}`)

  assert(
    'due_on 是 date 且可為 null',
    columnMap.get('due_on')?.data_type === 'date' && columnMap.get('due_on')?.is_nullable === 'YES',
    `type=${columnMap.get('due_on')?.data_type}, nullable=${columnMap.get('due_on')?.is_nullable}`,
  )
  assert(
    'done_at 是 timestamptz 且可為 null',
    columnMap.get('done_at')?.data_type === 'timestamp with time zone' &&
      columnMap.get('done_at')?.is_nullable === 'YES',
    `type=${columnMap.get('done_at')?.data_type}, nullable=${columnMap.get('done_at')?.is_nullable}`,
  )
  assert(
    'version not null 且預設 1',
    columnMap.get('version')?.is_nullable === 'NO' &&
      String(columnMap.get('version')?.column_default).includes('1'),
    `nullable=${columnMap.get('version')?.is_nullable}, default=${columnMap.get('version')?.column_default}`,
  )
  assert(
    'assignee_user_id 可為 null（不指定）',
    columnMap.get('assignee_user_id')?.is_nullable === 'YES',
    `nullable=${columnMap.get('assignee_user_id')?.is_nullable}`,
  )

  const rls = await db.query(
    `select relname from pg_class where relrowsecurity = true and relname = 'todos'`,
  )
  assert('todos 已啟用 RLS', rls.rows.length === 1, 'relrowsecurity 不是 true')

  const policies = await db.query(
    `select policyname from pg_policies
      where schemaname = 'public' and tablename = 'todos'
      order by policyname`,
  )
  const policyNames = policies.rows.map((row) => row.policyname)
  assert(
    'todos 有 select/insert/update/delete 四條政策',
    policyNames.length === 4,
    `只有 ${policyNames.length} 條：${policyNames.join(', ')}`,
  )
  assert(
    '政策名稱符合 0008（*_couple）',
    policyNames.every((name) => name.startsWith('todos_') && name.endsWith('_couple')),
    policyNames.join(', '),
  )

  const indexes = await db.query(
    `select indexname, indexdef from pg_indexes
      where schemaname = 'public' and tablename = 'todos' order by indexname`,
  )
  const indexNames = indexes.rows.map((row) => row.indexname)
  assert(
    '有 due 與 done 兩個索引',
    indexNames.includes('todos_couple_due_idx') && indexNames.includes('todos_couple_done_idx'),
    indexNames.join(', '),
  )
  const dueIndex = indexes.rows.find((row) => row.indexname === 'todos_couple_due_idx')
  assert(
    'due 索引是「未刪除」的部分索引',
    (dueIndex?.indexdef ?? '').toLowerCase().includes('where (deleted_at is null)'),
    dueIndex?.indexdef ?? '找不到索引',
  )

  const fk = await db.query(
    `select confdeltype from pg_constraint where conname = 'todos_couple_id_fkey'`,
  )
  assert(
    'couple_id FK 為 on delete cascade',
    fk.rows.length === 1 && fk.rows[0].confdeltype === 'c',
    `confdeltype=${fk.rows[0]?.confdeltype}`,
  )

  const triggers = await db.query(
    `select tgname from pg_trigger
      where tgrelid = 'public.todos'::regclass and not tgisinternal`,
  )
  assert(
    '有 todos_bump_version 觸發器',
    triggers.rows.some((row) => row.tgname === 'todos_bump_version'),
    triggers.rows.map((row) => row.tgname).join(', '),
  )

  const helper = await db.query(
    `select proname from pg_proc where proname = 'app_is_my_couple_member'`,
  )
  assert('函式 app_is_my_couple_member 存在', helper.rows.length === 1, '找不到函式')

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

  await asUser(db, USER_E)
  const thirdMember = await expectError(db, `select app_join_couple($1)`, [inviteA])
  assert('第三人無法加入已滿的 couple', Boolean(thirdMember), '第三人竟然加入了')

  // ---- 約束 ----
  await asUser(db, USER_A)
  const emptyTitle = await expectError(
    db,
    insertTodoSql(),
    [couple1, USER_A, '', null, null, null],
  )
  assert('標題空白被拒絕（check 約束）', Boolean(emptyTitle), '竟然接受空白標題')

  const longTitle = await expectError(
    db,
    insertTodoSql(),
    [couple1, USER_A, '字'.repeat(201), null, null, null],
  )
  assert('標題 201 字被拒絕', Boolean(longTitle), '竟然接受 201 字')

  const maxTitle = await db.query(insertTodoSql(), [
    couple1,
    USER_A,
    '字'.repeat(200),
    null,
    null,
    null,
  ])
  assert('標題 200 字可過', maxTitle.rows.length === 1, '200 字被拒絕')

  const longNotes = await expectError(
    db,
    insertTodoSql(),
    [couple1, USER_A, '備註太長', '字'.repeat(2001), null, null],
  )
  assert('備註 2001 字被拒絕', Boolean(longNotes), '竟然接受 2001 字')

  const badDate = await expectError(
    db,
    insertTodoSql(),
    [couple1, USER_A, '不存在的日期', null, null, '2026-02-30'],
  )
  assert('不存在的日期被拒絕', Boolean(badDate), '竟然接受 2026-02-30')

  // ---- 建立與可見性 ----
  const todoA = (
    await db.query(insertTodoSql(), [
      couple1,
      USER_A,
      '買牛奶',
      '記得買低脂',
      USER_B,
      TODAY,
    ])
  ).rows[0]
  assert(
    'A 可建立待辦並指派給 B（同 couple 成員）',
    Boolean(todoA) && todoA.version === 1,
    `version=${todoA?.version}`,
  )

  const undated = (
    await db.query(insertTodoSql(), [couple1, USER_A, '整理相簿', null, null, null])
  ).rows[0]
  assert(
    '到期日與指派都可為 null',
    Boolean(undated),
    '無法建立未定日期／未指派的待辦',
  )

  const assignStranger = await expectError(db, insertTodoSql(), [
    couple1,
    USER_A,
    '指派給外人',
    null,
    USER_C,
    null,
  ])
  assert(
    '不可指派給別的 couple 的成員（RLS with check）',
    Boolean(assignStranger),
    '竟然可以指派給外人',
  )

  const otherCouple = await expectError(db, insertTodoSql(), [
    couple2,
    USER_A,
    '寫進別人的 couple',
    null,
    null,
    null,
  ])
  assert('不可寫入別的 couple', Boolean(otherCouple), '竟然寫入 couple2')

  const fakeOwner = await expectError(db, insertTodoSql(), [
    couple1,
    USER_B,
    '冒用 B 的身分',
    null,
    null,
    null,
  ])
  assert('owner_id 必須是本人', Boolean(fakeOwner), '竟然可以冒用對方身分')

  await asUser(db, USER_B)
  const bVisible = await db.query(`select title from todos order by title`)
  const bTitles = bVisible.rows.map((row) => row.title)
  assert(
    'B 看得到 A 建立的待辦（生活兩人共享）',
    bTitles.includes('買牛奶') && bTitles.includes('整理相簿'),
    `B 看到：${bTitles.join(', ')}`,
  )

  await asUser(db, USER_C)
  const cVisible = await db.query(`select count(*)::int as n from todos`)
  assert(
    'C（另一對）看不到任何待辦',
    cVisible.rows[0].n === 0,
    `C 看到 ${cVisible.rows[0].n} 筆`,
  )

  const cUpdateTodo = await db.query(
    `update todos set title = 'C 偷改' where id = $1 returning id`,
    [todoA.id],
  )
  assert('C 改不到別對的待辦', cUpdateTodo.rows.length === 0, `改了 ${cUpdateTodo.rows.length} 列`)

  const cDeleteTodo = await db.query(`delete from todos where id = $1 returning id`, [todoA.id])
  assert('C 刪不掉別對的待辦', cDeleteTodo.rows.length === 0, `刪了 ${cDeleteTodo.rows.length} 列`)

  // ---- 共享編輯與版本 ----
  await asUser(db, USER_B)
  const bUpdate = await db.query(
    `update todos set title = '買鮮奶', done_at = now() where id = $1 returning id, version, done_at`,
    [todoA.id],
  )
  assert(
    'B 可勾選完成並修改 A 建立的待辦（共享編輯）',
    bUpdate.rows.length === 1 && bUpdate.rows[0].done_at !== null,
    `done_at=${bUpdate.rows[0]?.done_at}`,
  )
  assert(
    'update 觸發器把 version 1 → 2',
    bUpdate.rows[0]?.version === 2,
    `version=${bUpdate.rows[0]?.version}`,
  )

  const staleUpdate = await db.query(
    `update todos set title = '舊版本' where id = $1 and version = 1 returning id`,
    [todoA.id],
  )
  assert(
    '樂觀鎖：帶舊 version 的更新影響 0 列',
    staleUpdate.rows.length === 0,
    `影響 ${staleUpdate.rows.length} 列`,
  )

  const versionNow = await db.query(`select version from todos where id = $1`, [todoA.id])
  assert('版本衝突後 version 仍是 2', versionNow.rows[0]?.version === 2, `version=${versionNow.rows[0]?.version}`)

  const reassignStranger = await expectError(
    db,
    `update todos set assignee_user_id = $2 where id = $1 returning id`,
    [todoA.id, USER_C],
  )
  assert(
    'update 也不可指派給非成員（RLS with check）',
    Boolean(reassignStranger),
    '竟然改得成',
  )

  const updatedAt = await db.query(`select created_at, updated_at from todos where id = $1`, [
    todoA.id,
  ])
  assert(
    'updated_at 由觸發器更新（>= created_at）',
    new Date(updatedAt.rows[0].updated_at).getTime() >=
      new Date(updatedAt.rows[0].created_at).getTime(),
    `created=${updatedAt.rows[0].created_at}, updated=${updatedAt.rows[0].updated_at}`,
  )

  // ---- app_is_my_couple_member ----
  await asUser(db, USER_A)
  const helperPartner = await db.query(`select app_is_my_couple_member($1) as ok`, [USER_B])
  const helperStranger = await db.query(`select app_is_my_couple_member($1) as ok`, [USER_C])
  const helperNull = await db.query(`select app_is_my_couple_member(null) as ok`)
  assert(
    'helper：B 是同 couple 成員',
    helperPartner.rows[0].ok === true,
    `回傳 ${helperPartner.rows[0].ok}`,
  )
  assert(
    'helper：C 不是同 couple 成員',
    helperStranger.rows[0].ok === false,
    `回傳 ${helperStranger.rows[0].ok}`,
  )
  assert('helper：null 回 false', helperNull.rows[0].ok === false, `回傳 ${helperNull.rows[0].ok}`)

  // ---- 軟刪除（§7.1）----
  const softDelete = await db.query(
    `update todos set deleted_at = now() where id = $1 returning id`,
    [undated.id],
  )
  assert('A 可軟刪除待辦', softDelete.rows.length === 1, `影響 ${softDelete.rows.length} 列`)

  const stillVisible = await db.query(`select count(*)::int as n from todos where id = $1`, [
    undated.id,
  ])
  assert(
    'RLS 不過濾 deleted_at（已記錄的取捨 G4）',
    stillVisible.rows[0].n === 1,
    `查詢回傳 ${stillVisible.rows[0].n} 列`,
  )

  const listFiltered = await db.query(
    `select count(*)::int as n from todos where deleted_at is null`,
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
