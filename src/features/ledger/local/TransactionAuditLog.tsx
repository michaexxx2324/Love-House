import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { auditRepo } from '../../../data/repos/audit'
import type { AuditEntry } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import {
  formatAuditChangeLine,
  formatAuditTimestamp,
  summariseAuditChange,
} from './auditSummary'
import { errorMessage } from './errors'

/**
 * 交易修改紀錄（PROJECT.md §7.3-3：修改歷史交易必須留審計）。
 *
 * 資料來源只有一個：`auditRepo.listForEntity('transactions', transaction.id)`，
 * 新到舊。表單一開啟就載入一次（lazy：只在編輯模式掛載，新增模式不會查）。
 *
 * 每列顯示：
 * - 時間（本地時區 `YYYY-MM-DD HH:mm`）
 * - 操作者（目前使用者→「你」，否則「對方」）
 * - 變更摘要（金額／分類／備註／日期的前後值；刪除→「刪除此交易」）
 *
 * 唯讀：這裡沒有任何編輯或刪除入口——審計紀錄是 append-only（0001）。
 * 載入失敗不假裝沒有紀錄，顯示中文錯誤與「重試」。
 */

interface TransactionAuditLogProps {
  readonly transactionId: string
  /** 目前登入者 id；null＝還不知道（會顯示成「對方」以外的判斷失效，由畫面保證有值）。 */
  readonly viewerUserId: string | null
  /** 金額顯示用幣別（快照沒有 currency 時使用） */
  readonly currency: string
  /** category id → 顯示名稱（包含已刪除分類的中文說法） */
  readonly categoryLabel: (categoryId: string | null) => string
}

type AuditStatus = 'loading' | 'ready' | 'error'

export function TransactionAuditLog({
  transactionId,
  viewerUserId,
  currency,
  categoryLabel,
}: TransactionAuditLogProps) {
  const [entries, setEntries] = useState<readonly AuditEntry[]>([])
  const [status, setStatus] = useState<AuditStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    requestId.current += 1
    const currentRequest = requestId.current
    setStatus('loading')

    try {
      const list = await auditRepo.listForEntity('transactions', transactionId)
      if (requestId.current !== currentRequest) return
      setEntries(list)
      setError(null)
      setStatus('ready')
    } catch (caught) {
      if (requestId.current !== currentRequest) return
      setError(`讀取修改紀錄失敗：${errorMessage(caught)}`)
      setStatus('error')
    }
  }, [transactionId])

  useEffect(() => {
    void load()

    return () => {
      // 關閉表單或換交易時讓進行中的請求作廢。
      requestId.current += 1
    }
  }, [load])

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>修改紀錄</Text>
      <Text style={styles.readonly}>唯讀；每次修改或刪除交易都會留下紀錄（§7.3-3）。</Text>

      {status === 'loading' && entries.length === 0 ? (
        <Text style={styles.state}>讀取修改紀錄中…</Text>
      ) : status === 'error' && error !== null ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
          <Button label="重試" variant="secondary" onPress={() => void load()} />
        </View>
      ) : entries.length === 0 ? (
        <Text style={styles.state}>沒有修改紀錄</Text>
      ) : (
        entries.map((entry) => {
          const summary = summariseAuditChange(entry.before, entry.after, {
            currency,
            categoryLabel,
          })

          return (
            <View key={entry.id} style={styles.entry}>
              <Text style={styles.entryMeta}>
                {formatAuditTimestamp(entry.at)}・
                {entry.actorUserId === viewerUserId ? '你' : '對方'}
              </Text>

              {summary.kind === 'deleted' ? (
                <Text style={styles.entryLine}>刪除此交易</Text>
              ) : summary.kind === 'created' ? (
                <Text style={styles.entryLine}>建立此交易</Text>
              ) : summary.kind === 'unreadable' ? (
                <Text style={styles.entryLine}>無法讀取這次修改的內容</Text>
              ) : summary.kind === 'no-tracked-change' ? (
                <Text style={styles.entryLine}>沒有金額、分類、備註或日期的變更</Text>
              ) : (
                summary.changes.map((change) => (
                  <Text key={change.field} style={styles.entryLine}>
                    {formatAuditChangeLine(change)}
                  </Text>
                ))
              )}
            </View>
          )
        })
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    gap: spacing.xs,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  heading: { ...text.body, fontWeight: '700' },
  readonly: { ...text.caption },
  state: { ...text.caption, paddingVertical: spacing.xs },
  errorBox: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...text.caption, color: colors.danger },
  entry: { gap: 2, paddingVertical: spacing.sm },
  entryMeta: { ...text.caption, fontWeight: '600' },
  entryLine: { ...text.body },
})
