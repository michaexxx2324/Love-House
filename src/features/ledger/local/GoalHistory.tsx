import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { GoalDeposit, Wallet } from '../../../data/repos/types'
import { goalRepo } from '../../../data/repos/goals'
import { Button } from '../../../ui/components/Button'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { EmptyState } from './components/EmptyState'
import { errorMessage } from './errors'
import { formatDayHeading } from './format'
import { depositCreatorLabel, formatDepositAmount } from './goalFormat'
import { walletLabel } from './select'

/**
 * 某個存錢目標的存款歷史（新到舊）。
 *
 * 資料來源只有一個：`goalRepo.listDeposits(goalId)`；不在畫面自己排序或加總。
 * 每列顯示：日期、金額（正綠負紅，且帶 +/- 號）、錢包名稱、備註、建立者（自己／對方）。
 *
 * 重新載入時機：`refreshToken` 改變（GoalList 在存入／提出成功後遞增），
 * 以及第一次展開時掛載。載入失敗不假裝沒有紀錄，顯示錯誤與「重試」。
 */

interface GoalHistoryProps {
  readonly goalId: string
  readonly currency: string
  /** 含已歸檔錢包：存款可能來自已經歸檔的錢包，名稱仍要顯示出來 */
  readonly wallets: ReadonlyMap<string, Wallet>
  /** 目前登入者 id；null＝還不知道（建立者會顯示「未知」） */
  readonly viewerUserId: string | null
  /** 顯示名稱（自訂名稱或「自己／對方」）；不傳就沿用預設字眼。 */
  readonly viewerLabel?: string
  readonly partnerLabel?: string
  /** 每次變動就重新查一次（存入／提出成功後由 GoalList 遞增） */
  readonly refreshToken: number
}

type HistoryStatus = 'loading' | 'ready' | 'error'

export function GoalHistory({
  goalId,
  currency,
  wallets,
  viewerUserId,
  viewerLabel = '自己',
  partnerLabel = '對方',
  refreshToken,
}: GoalHistoryProps) {
  const [deposits, setDeposits] = useState<readonly GoalDeposit[]>([])
  const [status, setStatus] = useState<HistoryStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    requestId.current += 1
    const currentRequest = requestId.current
    setStatus('loading')

    try {
      const list = await goalRepo.listDeposits(goalId)
      if (requestId.current !== currentRequest) return
      setDeposits(list)
      setError(null)
      setStatus('ready')
    } catch (caught) {
      if (requestId.current !== currentRequest) return
      setError(`讀取存款紀錄失敗：${errorMessage(caught)}`)
      setStatus('error')
    }
  }, [goalId])

  useEffect(() => {
    void load()

    return () => {
      // 收起歷史或換目標時讓進行中的請求作廢。
      requestId.current += 1
    }
  }, [load, refreshToken])

  if (status === 'loading' && deposits.length === 0) {
    return <Text style={styles.state}>讀取存款紀錄中…</Text>
  }

  if (status === 'error' && error !== null) {
    return (
      <View style={styles.errorBox}>
        <Text style={styles.errorText}>{error}</Text>
        <Button label="重試" variant="secondary" onPress={() => void load()} />
      </View>
    )
  }

  if (deposits.length === 0) {
    return (
      <EmptyState
        compact
        title="還沒有存款紀錄"
        body="按「存入／提出」記第一筆；每筆都會連到選定的錢包，並影響上面的目標進度。"
      />
    )
  }

  return (
    <View style={styles.list}>
      <Text style={styles.heading}>存款歷史（新到舊）</Text>
      {deposits.map((deposit) => {
        const isDeposit = deposit.amountMinor > 0
        return (
          <View key={deposit.id} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowDate}>{formatDayHeading(deposit.occurredOn)}</Text>
              <Text style={styles.rowMeta}>
                {walletLabel(deposit.walletId, wallets)}・
                {depositCreatorLabel(deposit.createdBy, viewerUserId, viewerLabel, partnerLabel)}
                {deposit.note === null ? '' : `・${deposit.note}`}
              </Text>
            </View>
            <Text style={[styles.amount, isDeposit ? styles.amountIn : styles.amountOut]}>
              {formatDepositAmount(deposit.amountMinor, currency)}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { gap: spacing.xs },
  heading: { ...text.caption, fontWeight: '700', color: colors.textMuted },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  rowText: { flex: 1, gap: 2 },
  rowDate: { ...text.body, fontWeight: '600' },
  rowMeta: { ...text.caption },
  amount: { ...text.body, fontWeight: '700' },
  amountIn: { color: colors.success },
  amountOut: { color: colors.danger },
  state: { ...text.caption, paddingVertical: spacing.sm },
  errorBox: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...text.caption, color: colors.danger },
})
