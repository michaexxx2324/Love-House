/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）依序執行
 *   supabase/migrations/0001_init.sql
 *   supabase/migrations/0002_grants.sql
 *   supabase/migrations/0003_calendar.sql
 *   supabase/migrations/0004_attachments.sql
 * 並驗證日曆事件附件中介資料的關鍵行為
 * （PROJECT.md §4.2.8、§6.10、§6.12）。
 *
 * 刻意「不跑」supabase/migrations/0005_storage.sql：
 * 那支建立 storage.buckets / storage.objects 政策與 storage.foldername()，
 * 只有真實 Supabase 才有 storage schema；PGlite 是純 Postgres，
 * 跑下去只會得到 `schema "storage" does not exist`，驗不出任何有意義的東西。
 * Storage 層（路徑即權限）只能在真實 Supabase 用兩個帳號手動驗（見 0005 檔頭）。
 *
 * 限制（必須誠實說明）：PGlite 不是 Supabase。這裡建立 auth.uid() 的替身與
 * authenticated 角色，模擬 Supabase 的執行環境，驗證的是「SQL 語法與 RLS 邏輯」，
 * 不等於「已在真實 Supabase 上驗證」（§10-R17 仍須真機越權測試）。
 *
 * 用法：node scripts/verify-attachments.mjs
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// 為什麼不用 `import { PGlite } from '@electric-sql/pglite'`：
// PGlite 0.6.1 在 Node 23.10（本機 PATH 上的 node）初始化時，會自己非同步載入
// dist/pglite.wasm 與 dist/pglite.data；那個內部載入路徑會間歇性卡住
// （行程不結束、不報錯、CPU 幾乎為 0，看起來像 SQL 寫錯，其實是執行環境問題）。
// 這裡改成：
//   1. 用 CJS 入口 require（package exports 的 "require" 條件）
//   2. 自己先讀好兩個資產、自行編譯 WASM，再用 wasmModule / fsBundle 明確傳給 PGlite，
//      完全繞過那段不穩定的內部載入。
// Node 24 不需要這個繞法，但照樣能跑，兩種 Node 都驗過。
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
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'

const EVENT_START = '2026-12-10'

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

/** 建立事件，回傳 id（每次都用新的標題，避免與既有資料混淆）。 */
async function createEvent(db, coupleId, ownerId, title) {
  const created = await db.query(
    `insert into calendar_events (couple_id, owner_id, title, starts_on, all_day)
     values ($1, $2, $3, $4, true)
     returning id`,
    [coupleId, ownerId, title, EVENT_START],
  )
  return created.rows[0]?.id
}

async function insertAttachment(db, row) {
  const inserted = await db.query(
    `insert into calendar_event_attachments
       (couple_id, event_id, owner_id, storage_path, mime, bytes, width, height)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning id, couple_id, event_id, owner_id, storage_path, mime, bytes, width, height,
               deleted_at`,
    [
      row.coupleId,
      row.eventId,
      row.ownerId,
      row.storagePath,
      row.mime ?? 'image/jpeg',
      row.bytes ?? 123456,
      row.width ?? 1280,
      row.height ?? 960,
    ],
  )
  return inserted.rows[0]
}

async function main() {
  // ---- 模擬 Supabase 環境 ----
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
  pass('Supabase 環境替身（auth.uid / authenticated / anon）已建立')

  // ---- 1. 依序執行四支遷移（不含 0005_storage.sql） ----
  for (const migrationPath of MIGRATIONS) {
    try {
      const sql = await readFile(migrationPath, 'utf8')
      await db.exec(sql)
      pass('migration 可執行', migrationPath)
    } catch (error) {
      fail('migration 可執行', `${migrationPath}：${String(error.message).split('\n')[0]}`)
      report()
      process.exit(1)
    }
  }

  // ---- 2. 表存在且已啟用 RLS ----
  const tables = await db.query(
    `select c.relname as table_name, c.relrowsecurity as rls
       from pg_class as c
      where c.relnamespace = 'public'::regnamespace
        and c.relkind = 'r'
        and c.relname = 'calendar_event_attachments'`,
  )
  assert('表存在：calendar_event_attachments', tables.rows.length === 1, '找不到表')
  assert(
    '已啟用 RLS：calendar_event_attachments',
    tables.rows[0]?.rls === true,
    'relrowsecurity = false',
  )

  // ---- 3. 四條政策（select / insert / update / delete） ----
  const policies = await db.query(
    `select cmd::text as cmd, policyname
       from pg_policies
      where schemaname = 'public'
        and tablename = 'calendar_event_attachments'`,
  )
  const commands = new Set(policies.rows.map((row) => row.cmd))
  for (const cmd of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    assert(`政策存在：${cmd.toLowerCase()}`, commands.has(cmd), `缺 ${cmd} 政策`)
  }

  // ---- 4. 需求指定的兩個索引 ----
  const indexes = await db.query(
    `select indexname
       from pg_indexes
      where schemaname = 'public'
        and tablename = 'calendar_event_attachments'`,
  )
  const indexNames = new Set(indexes.rows.map((row) => row.indexname))
  assert(
    '索引存在：calendar_event_attachments_event_id_idx',
    indexNames.has('calendar_event_attachments_event_id_idx'),
    '找不到 event_id 索引',
  )
  assert(
    '索引存在：calendar_event_attachments_couple_deleted_at_idx',
    indexNames.has('calendar_event_attachments_couple_deleted_at_idx'),
    '找不到 (couple_id, deleted_at) 索引',
  )

  // ---- 5. 兩個使用者、一對 couple ----
  await asUser(db, USER_A)
  let inviteCode = null
  try {
    const created = await db.query(`select app_create_couple() as code`)
    inviteCode = created.rows[0]?.code
    assert('A 可建立配對並取得邀請碼', typeof inviteCode === 'string', '回傳值為空')
  } catch (error) {
    fail('A 可建立配對', String(error.message).split('\n')[0])
  }

  await asUser(db, USER_B)
  let coupleId = null
  try {
    const joined = await db.query(`select app_join_couple($1) as id`, [inviteCode])
    coupleId = joined.rows[0]?.id
    assert('B 可用邀請碼加入（一對 couple）', Boolean(coupleId), '回傳 couple id 為空')
  } catch (error) {
    fail('B 可用邀請碼加入', String(error.message).split('\n')[0])
  }

  if (!coupleId) {
    report()
    process.exit(1)
  }

  // 第三個使用者自建第二對 couple：只用來驗「couple 邊界」的負面測試。
  await asUser(db, USER_C)
  let otherCoupleId = null
  try {
    await db.query(`select app_create_couple() as code`)
    const own = await db.query(`select app_my_couple_id() as id`)
    otherCoupleId = own.rows[0]?.id
    assert('C 建立另一對 couple（負面測試用）', Boolean(otherCoupleId), '回傳值為空')
  } catch (error) {
    fail('C 建立另一對 couple', String(error.message).split('\n')[0])
  }

  // ---- 6. A 建立共享事件 ----
  await asUser(db, USER_A)
  let eventId = null
  try {
    eventId = await createEvent(db, coupleId, USER_A, '看電影（附件測試）')
    assert('A 可建立日曆事件', Boolean(eventId), 'insert 未回傳 id')
  } catch (error) {
    fail('A 可建立日曆事件', String(error.message).split('\n')[0])
  }

  if (!eventId) {
    report()
    process.exit(1)
  }

  // ---- 7. A 上傳一筆附件中介資料 ----
  const storagePathA = `${coupleId}/${eventId}/photo-a.jpg`
  let attachmentA = null
  try {
    attachmentA = await insertAttachment(db, {
      coupleId,
      eventId,
      ownerId: USER_A,
      storagePath: storagePathA,
    })
    assert('A 可寫入附件中介資料', Boolean(attachmentA?.id), 'insert 未回傳 id')
    assert('owner_id 記錄為 A', attachmentA?.owner_id === USER_A, 'owner_id 不符')
    assert('bytes 正確寫入', Number(attachmentA?.bytes) === 123456, `實際 ${attachmentA?.bytes}`)
    assert(
      'width / height 正確寫入',
      attachmentA?.width === 1280 && attachmentA?.height === 960,
      `實際 ${attachmentA?.width}x${attachmentA?.height}`,
    )
  } catch (error) {
    fail('A 可寫入附件中介資料', String(error.message).split('\n')[0])
  }

  // ---- 8. 日曆共享：B 看得到 A 上傳的附件（§4.2.8 / Q26） ----
  await asUser(db, USER_B)
  try {
    const rows = await db.query(
      `select id, owner_id from calendar_event_attachments
        where event_id = $1 and deleted_at is null`,
      [eventId],
    )
    assert('B 看得到 A 上傳的附件（日曆共享，§4.2.8）', rows.rows.length === 1, `B 看到 ${rows.rows.length} 筆`)
  } catch (error) {
    fail('B 看得到 A 上傳的附件', String(error.message).split('\n')[0])
  }

  // ---- 9. B 不可用 A 當 owner_id 插入（RLS insert with check） ----
  const forgedOwner = await expectError(
    db,
    `insert into calendar_event_attachments
       (couple_id, event_id, owner_id, storage_path, mime, bytes)
     values ($1, $2, $3, $4, 'image/jpeg', 1000)`,
    [coupleId, eventId, USER_A, `${coupleId}/${eventId}/forged.jpg`],
  )
  assert('B 不可用 A 當 owner_id 插入附件', Boolean(forgedOwner), '竟然插入成功')

  // ---- 10. 跨 couple：B 不可寫入、C 看不到 ----
  if (otherCoupleId) {
    const crossCouple = await expectError(
      db,
      `insert into calendar_event_attachments
         (couple_id, event_id, owner_id, storage_path, mime, bytes)
       values ($1, $2, $3, $4, 'image/jpeg', 1000)`,
      [otherCoupleId, eventId, USER_B, `${otherCoupleId}/${eventId}/cross.jpg`],
    )
    assert('B 不可把附件寫進別的 couple', Boolean(crossCouple), '竟然寫入成功')
  }

  await asUser(db, USER_C)
  try {
    const rows = await db.query(
      `select count(*)::int as n from calendar_event_attachments`,
    )
    assert('C 看不到別的 couple 的附件', rows.rows[0].n === 0, `C 看到 ${rows.rows[0].n} 筆`)
  } catch (error) {
    fail('C 看不到別的 couple 的附件', String(error.message).split('\n')[0])
  }

  // ---- 11. 約束：bytes > 0、storage_path 唯一 ----
  await asUser(db, USER_A)
  const zeroBytes = await expectError(
    db,
    `insert into calendar_event_attachments
       (couple_id, event_id, owner_id, storage_path, mime, bytes)
     values ($1, $2, $3, $4, 'image/jpeg', 0)`,
    [coupleId, eventId, USER_A, `${coupleId}/${eventId}/zero-bytes.jpg`],
  )
  assert('bytes = 0 被拒絕（check）', Boolean(zeroBytes), '竟然寫入成功')

  const duplicatePath = await expectError(
    db,
    `insert into calendar_event_attachments
       (couple_id, event_id, owner_id, storage_path, mime, bytes)
     values ($1, $2, $3, $4, 'image/jpeg', 1000)`,
    [coupleId, eventId, USER_A, storagePathA],
  )
  assert('storage_path 重複被拒絕（unique）', Boolean(duplicatePath), '竟然插入成功')

  // ---- 12. 軟刪除：deleted_at 有值後列表看不到，資料列還在 ----
  await asUser(db, USER_B)
  let softDeleted = null
  try {
    const removed = await db.query(
      `update calendar_event_attachments set deleted_at = now() where id = $1 returning deleted_at`,
      [attachmentA.id],
    )
    softDeleted = removed.rows[0]?.deleted_at
    assert('B 可軟刪除 A 上傳的附件（共享編輯，update 政策）', Boolean(softDeleted), 'deleted_at 仍為 null')
  } catch (error) {
    fail('B 可軟刪除 A 上傳的附件', String(error.message).split('\n')[0])
  }

  try {
    const visible = await db.query(
      `select count(*)::int as n from calendar_event_attachments where deleted_at is null`,
    )
    assert('軟刪除後列表查不到該附件', visible.rows[0].n === 0, `仍看到 ${visible.rows[0].n} 筆`)

    const stillThere = await db.query(
      `select count(*)::int as n, count(deleted_at)::int as deleted
         from calendar_event_attachments`,
    )
    assert(
      '軟刪除是 update 不是硬刪除（資料列仍在）',
      stillThere.rows[0].n === 1 && stillThere.rows[0].deleted === 1,
      `資料列 ${stillThere.rows[0].n} 筆、已標記 ${stillThere.rows[0].deleted} 筆`,
    )
  } catch (error) {
    fail('軟刪除後列表查不到該附件', String(error.message).split('\n')[0])
  }

  // ---- 13. event_id 外鍵：刪事件連帶刪附件 ----
  await asUser(db, USER_A)
  let event2 = null
  try {
    event2 = await createEvent(db, coupleId, USER_A, '刪除測試事件')
    await insertAttachment(db, {
      coupleId,
      eventId: event2,
      ownerId: USER_A,
      storagePath: `${coupleId}/${event2}/photo-b.jpg`,
    })
    const before = await db.query(
      `select count(*)::int as n from calendar_event_attachments where event_id = $1`,
      [event2],
    )
    assert('事件 2 有一筆附件（cascade 前置）', before.rows[0].n === 1, `實際 ${before.rows[0].n} 筆`)

    await db.query(`delete from calendar_events where id = $1`, [event2])

    const after = await db.query(
      `select count(*)::int as n from calendar_event_attachments where event_id = $1`,
      [event2],
    )
    assert('刪除事件會 cascade 刪除附件中介資料', after.rows[0].n === 0, `仍有 ${after.rows[0].n} 筆`)

    const firstEventStill = await db.query(
      `select count(*)::int as n from calendar_event_attachments where event_id = $1`,
      [eventId],
    )
    assert(
      '刪事件 2 不影響事件 1 的附件',
      firstEventStill.rows[0].n === 1,
      `事件 1 剩 ${firstEventStill.rows[0].n} 筆`,
    )
  } catch (error) {
    fail('event_id 外鍵 cascade', String(error.message).split('\n')[0])
  }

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
