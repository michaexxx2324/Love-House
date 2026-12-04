import { describe, expect, it } from 'vitest'

import {
  formatAuditChangeLine,
  formatAuditTimestamp,
  summariseAuditChange,
} from './auditSummary'

const CATEGORY_NAMES: Readonly<Record<string, string>> = {
  food: '餐飲',
  transport: '交通',
}

function categoryLabel(categoryId: string | null): string {
  if (categoryId === null) return '未分類'
  return CATEGORY_NAMES[categoryId] ?? '已刪除的分類'
}

describe('summariseAuditChange', () => {
  it('after 為 null：刪除此交易', () => {
    const summary = summariseAuditChange({ id: 't1' }, null, {
      currency: 'HKD',
      categoryLabel,
    })
    expect(summary).toEqual({ kind: 'deleted', changes: [] })
  })

  it('before 為 null：建立此交易', () => {
    const summary = summariseAuditChange(null, { id: 't1' }, {
      currency: 'HKD',
      categoryLabel,
    })
    expect(summary).toEqual({ kind: 'created', changes: [] })
  })

  it('四欄都有變：列出前後值（camelCase 快照，transactionRepo 實際寫入的形狀）', () => {
    const before = {
      amountMinor: 10000,
      currency: 'HKD',
      categoryId: 'food',
      note: '午餐',
      occurredOn: '2026-12-01',
    }
    const after = {
      amountMinor: 12000,
      currency: 'HKD',
      categoryId: 'transport',
      note: '晚餐',
      occurredOn: '2026-12-02',
    }

    const summary = summariseAuditChange(before, after, { currency: 'HKD', categoryLabel })

    expect(summary.kind).toBe('changed')
    expect(summary.changes).toEqual([
      { field: 'amount', label: '金額', before: 'HKD 100.00', after: 'HKD 120.00' },
      { field: 'category', label: '分類', before: '餐飲', after: '交通' },
      { field: 'note', label: '備註', before: '午餐', after: '晚餐' },
      { field: 'date', label: '日期', before: '2026-12-01', after: '2026-12-02' },
    ])
  })

  it('snake_case 快照（資料庫列形狀）也讀得到', () => {
    const before = {
      amount_minor: 5000,
      category_id: null,
      note: null,
      occurred_on: '2026-12-01',
    }
    const after = {
      amount_minor: 5000,
      category_id: null,
      note: '補記',
      occurred_on: '2026-12-01',
    }

    const summary = summariseAuditChange(before, after, { currency: 'HKD', categoryLabel })

    expect(summary.kind).toBe('changed')
    expect(summary.changes).toEqual([
      { field: 'note', label: '備註', before: '（無）', after: '補記' },
    ])
  })

  it('只有這四欄以外的變更（例如版本）→ 標示沒有這四項的變更', () => {
    const before = {
      amountMinor: 5000,
      categoryId: null,
      note: null,
      occurredOn: '2026-12-01',
      version: 1,
    }
    const after = {
      amountMinor: 5000,
      categoryId: null,
      note: null,
      occurredOn: '2026-12-01',
      version: 2,
    }

    const summary = summariseAuditChange(before, after, { currency: 'HKD', categoryLabel })

    expect(summary).toEqual({ kind: 'no-tracked-change', changes: [] })
  })

  it('快照不是物件 → 不猜內容，標示無法讀取', () => {
    expect(
      summariseAuditChange({ id: 't1' }, 'not-an-object', {
        currency: 'HKD',
        categoryLabel,
      }),
    ).toEqual({ kind: 'unreadable', changes: [] })
  })

  it('快照沒有 currency 時用呼叫方給的幣別顯示金額', () => {
    const summary = summariseAuditChange(
      { amountMinor: 500 },
      { amountMinor: 600 },
      { currency: 'JPY', categoryLabel },
    )
    expect(summary.changes[0]).toEqual({
      field: 'amount',
      label: '金額',
      before: 'JPY 500',
      after: 'JPY 600',
    })
  })

  it('未提供 categoryLabel 時用中性說法，不顯示 uuid', () => {
    const summary = summariseAuditChange(
      { category_id: null },
      { category_id: 'deadbeef' },
      { currency: 'HKD' },
    )
    expect(summary.changes).toEqual([
      { field: 'category', label: '分類', before: '未分類', after: '（未知分類）' },
    ])
  })
})

describe('formatAuditChangeLine', () => {
  it('排成「欄位：前 → 後」', () => {
    expect(
      formatAuditChangeLine({
        field: 'amount',
        label: '金額',
        before: 'HKD 100.00',
        after: 'HKD 120.00',
      }),
    ).toBe('金額：HKD 100.00 → HKD 120.00')
  })
})

describe('formatAuditTimestamp', () => {
  it('用本地時區顯示 YYYY-MM-DD HH:mm', () => {
    // 以本地時間建立再轉 ISO，確保任何時區跑測試都得到同一個本地時間。
    const local = new Date(2026, 11, 3, 21, 5, 0, 0)
    expect(formatAuditTimestamp(local.toISOString())).toBe('2026-12-03 21:05')
  })

  it('格式壞掉時原樣顯示，不讓整個紀錄消失', () => {
    expect(formatAuditTimestamp('not-a-date')).toBe('not-a-date')
  })
})
