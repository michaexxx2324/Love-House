import { describe, expect, it } from 'vitest'
import { buildCsv, buildFileName, escapeCsvField } from './csv'
import type { ExportRow } from './csv'

function row(overrides: Partial<ExportRow> = {}): ExportRow {
  return {
    occurredOn: '2026-12-03',
    kind: 'expense',
    ledgerName: '我的帳本',
    walletName: '現金',
    categoryName: '飲食',
    note: '午餐',
    amountMinor: 12000,
    currency: 'HKD',
    fxRate: 1,
    shareMinor: 12000,
    attribution: 'self',
    ocrStatus: 'confirmed',
    ...overrides,
  }
}

describe('escapeCsvField', () => {
  it('普通字串不加引號', () => {
    expect(escapeCsvField('午餐')).toBe('午餐')
  })

  it('含逗號要加引號', () => {
    expect(escapeCsvField('午餐,飲品')).toBe('"午餐,飲品"')
  })

  it('含引號要加倍', () => {
    expect(escapeCsvField('她說"好"')).toBe('"她說""好"""')
  })

  it('含換行要加引號', () => {
    expect(escapeCsvField('第一行\n第二行')).toBe('"第一行\n第二行"')
  })
})

describe('buildCsv', () => {
  it('開頭有 BOM（Excel 中文不亂碼）', () => {
    expect(buildCsv([]).startsWith('\uFEFF')).toBe(true)
  })

  it('只有表頭時仍是一行', () => {
    const csv = buildCsv([])
    expect(csv).toContain('日期,類型,帳本,錢包,分類,備註,金額,幣別,匯率,我的份額,共同/私人,狀態')
  })

  it('金額依幣別小數位換算', () => {
    const csv = buildCsv([row({ amountMinor: 12000, currency: 'HKD' })])
    expect(csv).toContain('120.00')
  })

  it('日圓 0 位小數不會多出 .00', () => {
    const csv = buildCsv([row({ amountMinor: 1500, currency: 'JPY', shareMinor: 1500 })])
    expect(csv).toContain('1500,JPY')
  })

  it('我的份額用結算幣別的小數位（JPY 錢包 + HKD 結算）', () => {
    const csv = buildCsv([
      row({
        currency: 'JPY',
        amountMinor: 1500,
        shareMinor: 7800,
        shareCurrency: 'HKD',
      }),
    ])
    // 原幣 1500 JPY；份額 7800 最小單位 HKD → 78.00
    expect(csv).toContain('1500,JPY')
    expect(csv).toContain('78.00')
  })

  it('共同交易標成「共同」', () => {
    const csv = buildCsv([row({ attribution: 'shared' })])
    expect(csv).toContain('共同')
  })

  it('沒有分類時填「未分類」', () => {
    const csv = buildCsv([row({ categoryName: null })])
    expect(csv).toContain('未分類')
  })

  it('備註含逗號不會撐破欄位', () => {
    const csv = buildCsv([row({ note: '午餐,加飲品' })])
    expect(csv).toContain('"午餐,加飲品"')
  })

  it('每行欄數一致', () => {
    const csv = buildCsv([row(), row({ id: 'x' } as Partial<ExportRow>)])
    const lines = csv.replace('\uFEFF', '').trim().split('\r\n')
    const counts = lines.map((line) => line.match(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g)?.length ?? 0)
    expect(new Set(counts).size).toBe(1)
  })
})

describe('buildFileName', () => {
  it('含起訖日期', () => {
    expect(buildFileName('2026-01-01', '2026-03-31')).toBe(
      'lovehouse-2026-01-01-2026-03-31.csv',
    )
  })
})
