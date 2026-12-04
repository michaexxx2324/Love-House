/**
 * 用 PGlite（真正的 Postgres 編譯成 WASM）依序執行
 *   supabase/migrations/0001_init.sql
 *   supabase/migrations/0002_grants.sql
 *   supabase/migrations/0003_calendar.sql
 * 並驗證日曆的關鍵行為（PROJECT.md §4.1、§4.2.8、§6.2、§6.10）。
 *
 * 為什麼要這樣做：SQL 只看肉眼看不出政策寫反、觸發器沒掛、unique 沒生效。
 * 這裡建立 auth.uid() 的替身與 authenticated / anon 角色，模擬 Supabase 的執行環境。
 *
 * 限制（必須誠實說明）：PGlite 不是 Supabase。它沒有 Supabase 的 auth schema、
 * JWT 來源與預設權限。這裡驗證的是「SQL 語法與 RLS 邏輯」，
 * 不等於「已在真實 Supabase 上驗證」（§10-R17 仍須真機越權測試）。
 *
 * 用法：node scripts/verify-calendar.mjs
 */

import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

// 為什麼不用 ESM import，而且還要自己載 WASM：
// 本機預設的 Node v23.10.0 上，PGlite 0.6.1 初始化時會自己非同步載入
// dist/pglite.wasm 與 dist/pglite.data；那段內部載入會間歇性卡住
// （行程不結束、不報錯、CPU 幾乎為 0）。只改 CJS 仍然會卡。
// 穩定做法：
//   1. 用 CJS 入口 require
//   2. 自己讀兩個資產、自行 WebAssembly.compile，再用 wasmModule / fsBundle 明確傳入
// Node 24 不需要這個繞法，但照樣能跑（兩種 Node 都驗過）。
// 參照 scripts/verify-attachments.mjs 的相同寫法。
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
]

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const USER_C = '33333333-3333-4333-8333-333333333333'

const EVENT_START = '2026-12-10'
const OCCURRENCE = '2026-12-12'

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

  // ---- 1. 依序執行三支遷移 ----
  for (const path of MIGRATIONS) {
    try {
      const sql = await readFile(path, 'utf8')
      await db.exec(sql)
      pass('migration 可執行', path)
    } catch (error) {
      fail('migration 可執行', `${path}：${String(error.message).split('\n')[0]}`)
      report()
      process.exit(1)
    }
  }

  // ---- 2. 表存在且已啟用 RLS ----
  const expected = ['calendar_events', 'event_exceptions']
  const tables = await db.query(
    `select c.relname as table_name, c.relrowsecurity as rls
       from pg_class as c
      where c.relnamespace = 'public'::regnamespace
        and c.relkind = 'r'`,
  )
  const byName = new Map(tables.rows.map((r) => [r.table_name, r]))
  for (const t of expected) {
    assert(`表存在：${t}`, byName.has(t), `找不到 ${t}`)
    assert(`已啟用 RLS：${t}`, byName.get(t)?.rls === true, 'relrowsecurity = false')
  }

  // ---- 3. 建立兩個使用者、一對 couple ----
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

  // ---- 4. A 建立共享日曆事件（含重複規則） ----
  await asUser(db, USER_A)
  let eventId = null
  let eventVersion = 0
  try {
    const created = await db.query(
      `insert into calendar_events
         (couple_id, owner_id, title, notes, starts_on, starts_at, ends_on, ends_at,
          all_day, recurrence)
       values ($1, $2, '看電影', '記得買票', $3, null, null, null, true,
               '{"freq":"weekly","interval":1,"byWeekday":[3],"until":null,"count":null}'::jsonb)
       returning id, version, owner_id`,
      [coupleId, USER_A, EVENT_START],
    )
    eventId = created.rows[0]?.id
    eventVersion = created.rows[0]?.version
    assert('A 可建立日曆事件', Boolean(eventId), 'insert 未回傳 id')
    assert('新事件 version = 1', eventVersion === 1, `實際 ${eventVersion}`)
    assert('owner_id 記錄為 A', created.rows[0]?.owner_id === USER_A, 'owner_id 不符')
  } catch (error) {
    fail('A 可建立日曆事件', String(error.message).split('\n')[0])
  }

  // ---- 5. 日曆共享：B 看得到 A 的事件 ----
  await asUser(db, USER_B)
  try {
    const rows = await db.query(`select id, title from calendar_events where id = $1`, [eventId])
    assert(
      'B 看得到 A 建立的日曆事件（共享，§4.2.8 / Q26）',
      rows.rows.length === 1,
      `B 看到 ${rows.rows.length} 筆`,
    )
  } catch (error) {
    fail('B 看得到 A 建立的事件', String(error.message).split('\n')[0])
  }

  // ---- 6. B 可改 A 的事件（共享編輯），version 遞增 ----
  try {
    const updated = await db.query(
      `update calendar_events set title = '看電影（B 改）' where id = $1 returning version, owner_id`,
      [eventId],
    )
    const newVersion = updated.rows[0]?.version
    assert('B 可修改 A 的事件（共享編輯）', updated.rows.length === 1, '更新 0 列')
    assert('version 由 1 遞增為 2（觸發器）', newVersion === 2, `實際 ${newVersion}`)
    assert('修改後 owner_id 不變', updated.rows[0]?.owner_id === USER_A, 'owner_id 被改掉')
  } catch (error) {
    fail('B 可修改 A 的事件', String(error.message).split('\n')[0])
  }

  // ---- 7. 樂觀鎖：舊 version 更新影響 0 列（§6.2） ----
  try {
    const stale = await db.query(
      `update calendar_events set title = '過期更新' where id = $1 and version = 1 returning id`,
      [eventId],
    )
    assert('樂觀鎖：version 不符時更新 0 列', stale.rows.length === 0, `竟然更新 ${stale.rows.length} 列`)
  } catch (error) {
    fail('樂觀鎖：version 不符時更新 0 列', String(error.message).split('\n')[0])
  }

  // ---- 8. couple 邊界：B 不可把事件搬走、不可寫入別的 couple ----
  if (otherCoupleId) {
    const moved = await expectError(
      db,
      `update calendar_events set couple_id = $1 where id = $2`,
      [otherCoupleId, eventId],
    )
    assert('B 不可把事件 couple_id 改成別的 couple', Boolean(moved), '竟然改成功')

    const forged = await expectError(
      db,
      `insert into calendar_events (couple_id, owner_id, title, starts_on, all_day)
       values ($1, $2, '偽造事件', $3, true)`,
      [otherCoupleId, USER_B, EVENT_START],
    )
    assert('B 不可寫入別的 couple 的事件', Boolean(forged), '竟然寫入成功')
  }

  // ---- 9. C 看不到 A / B 的事件 ----
  await asUser(db, USER_C)
  try {
    const rows = await db.query(`select count(*)::int as n from calendar_events`)
    assert('C 看不到別的 couple 的事件', rows.rows[0].n === 0, `C 看到 ${rows.rows[0].n} 筆`)
  } catch (error) {
    fail('C 看不到別的 couple 的事件', String(error.message).split('\n')[0])
  }

  // ---- 10. 重複系列：listBetween 的重疊條件（starts_on 早於查詢範圍） ----
  await asUser(db, USER_B)
  try {
    const rows = await db.query(
      `select count(*)::int as n
         from calendar_events
        where deleted_at is null
          and starts_on <= $1
          and (recurrence is not null or ends_on is null or ends_on >= $2)`,
      ['2027-01-31', '2027-01-01'],
    )
    assert(
      '重複系列即使 starts_on 早於查詢範圍仍會被取回（§4.1 一鍵重複）',
      rows.rows[0].n === 1,
      `取回 ${rows.rows[0].n} 筆`,
    )
  } catch (error) {
    fail('重複系列重疊條件', String(error.message).split('\n')[0])
  }

  // ---- 11. event_exceptions：只刪這一次 + unique 生效 ----
  await asUser(db, USER_A)
  try {
    await db.query(
      `insert into event_exceptions (couple_id, event_id, occurrence_date, kind)
       values ($1, $2, $3, 'cancelled')`,
      [coupleId, eventId, OCCURRENCE],
    )
    pass('A 可取消單次發生（只刪這一次）')
  } catch (error) {
    fail('A 可取消單次發生', String(error.message).split('\n')[0])
  }

  await asUser(db, USER_B)
  try {
    const rows = await db.query(`select count(*)::int as n from event_exceptions`)
    assert('B 看得到取消紀錄（共享）', rows.rows[0].n === 1, `B 看到 ${rows.rows[0].n} 筆`)
  } catch (error) {
    fail('B 看得到取消紀錄', String(error.message).split('\n')[0])
  }

  const duplicate = await expectError(
    db,
    `insert into event_exceptions (couple_id, event_id, occurrence_date, kind)
     values ($1, $2, $3, 'cancelled')`,
    [coupleId, eventId, OCCURRENCE],
  )
  assert('event_exceptions unique (event_id, occurrence_date) 生效', Boolean(duplicate), '重複竟然成功')

  await asUser(db, USER_C)
  try {
    const rows = await db.query(`select count(*)::int as n from event_exceptions`)
    assert('C 看不到別的 couple 的取消紀錄', rows.rows[0].n === 0, `C 看到 ${rows.rows[0].n} 筆`)
  } catch (error) {
    fail('C 看不到別的 couple 的取消紀錄', String(error.message).split('\n')[0])
  }

  // ---- 12. 約束：title 1..200、ends_on 不可早於 starts_on ----
  await asUser(db, USER_A)
  const emptyTitle = await expectError(
    db,
    `insert into calendar_events (couple_id, owner_id, title, starts_on, all_day)
     values ($1, $2, '', $3, true)`,
    [coupleId, USER_A, EVENT_START],
  )
  assert('title 空字串被拒絕（1..200）', Boolean(emptyTitle), '竟然寫入成功')

  const badRange = await expectError(
    db,
    `insert into calendar_events (couple_id, owner_id, title, starts_on, ends_on, all_day)
     values ($1, $2, '跨日事件', $3, '2026-12-09', true)`,
    [coupleId, USER_A, EVENT_START],
  )
  assert('ends_on 早於 starts_on 被拒絕', Boolean(badRange), '竟然寫入成功')

  // ---- 13. 軟刪除：deleted_at 設起來後列表看不到（§4.1 刪除全部） ----
  try {
    const removed = await db.query(
      `update calendar_events set deleted_at = now() where id = $1 and version = 2 returning version, deleted_at`,
      [eventId],
    )
    const removedVersion = removed.rows[0]?.version
    assert('軟刪除成功（deleted_at 有值）', Boolean(removed.rows[0]?.deleted_at), 'deleted_at 仍為 null')
    assert('軟刪除也會遞增 version', removedVersion === 3, `實際 ${removedVersion}`)
  } catch (error) {
    fail('軟刪除成功', String(error.message).split('\n')[0])
  }

  await asUser(db, USER_B)
  try {
    const rows = await db.query(
      `select count(*)::int as n from calendar_events where deleted_at is null`,
    )
    assert('軟刪除後列表查不到該事件', rows.rows[0].n === 0, `仍看到 ${rows.rows[0].n} 筆`)
  } catch (error) {
    fail('軟刪除後列表查不到該事件', String(error.message).split('\n')[0])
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
