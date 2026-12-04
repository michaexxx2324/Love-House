import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Trip } from '../../../data/repos/types'
import { formatMinor } from '../../../lib/money'
import type { Minor } from '../../../lib/money'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { dateStatusOf, formatDateRange, statusLabel } from './format'

/**
 * 旅行總覽的一張卡片（PROJECT.md §4.2.3「旅行總覽頁」）。
 *
 * 顯示名稱、地點、起訖日、日期狀態與總支出；有預算時多一條使用率。
 * 總支出是「兩人合計的全額」，由呼叫方用 transactionRepo + countsInReports 算好傳入，
 * 卡片本身不碰資料層。
 */

interface TripCardProps {
  readonly trip: Trip
  readonly totalMinor: Minor
  readonly expenseCount: number
  /** 今天的 YYYY-MM-DD（由畫面統一取得，避免每張卡各自讀時間） */
  readonly today: string
  readonly onPress: (trip: Trip) => void
}

export function TripCard({ trip, totalMinor, expenseCount, today, onPress }: TripCardProps) {
  const status = dateStatusOf(trip, today)
  const budgetMinor = trip.budgetMinor
  const usedRatio =
    budgetMinor !== null && budgetMinor > 0 ? totalMinor / budgetMinor : null
  const overBudget = budgetMinor !== null && totalMinor > budgetMinor
  const barPercent =
    usedRatio === null ? 0 : Math.min(100, Math.round(usedRatio * 100))

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`旅行：${trip.name}，${statusLabel(status)}，總支出 ${formatMinor(
        totalMinor,
        trip.settlementCurrency,
      )}`}
      onPress={() => onPress(trip)}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
    >
      <View style={styles.topRow}>
        <Text style={styles.name} numberOfLines={1}>
          {trip.name}
        </Text>
        <Text
          style={[
            styles.statusBadge,
            status === 'finished' ? styles.finishedBadge : styles.ongoingBadge,
          ]}
        >
          {statusLabel(status)}
        </Text>
      </View>

      {trip.destination !== null && trip.destination.trim().length > 0 ? (
        <Text style={styles.destination} numberOfLines={1}>
          地點：{trip.destination}
        </Text>
      ) : null}

      <Text style={styles.dates}>
        {formatDateRange(trip.startsOn, trip.endsOn)}
      </Text>

      <View style={styles.amountRow}>
        <Text style={styles.amount}>{formatMinor(totalMinor, trip.settlementCurrency)}</Text>
        <Text style={styles.count}>{expenseCount} 筆支出</Text>
      </View>

      {budgetMinor !== null ? (
        <View style={styles.budgetBlock}>
          <View style={styles.budgetHeader}>
            <Text style={styles.budgetLabel}>
              預算 {formatMinor(budgetMinor, trip.settlementCurrency)}
            </Text>
            <Text style={[styles.budgetPercent, overBudget ? styles.overText : null]}>
              {overBudget ? '超出預算' : `${barPercent}%`}
            </Text>
          </View>
          <View style={styles.barTrack}>
            <View
              style={[
                styles.barFill,
                overBudget ? styles.barFillOver : null,
                { width: `${barPercent}%` },
              ]}
            />
          </View>
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { ...text.title, flex: 1 },
  statusBadge: {
    ...text.caption,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
    borderRadius: radius.full,
    overflow: 'hidden',
    fontWeight: '700',
  },
  ongoingBadge: { color: colors.primary, backgroundColor: colors.primarySoft },
  finishedBadge: { color: colors.textMuted, backgroundColor: colors.surfaceMuted },
  destination: { ...text.caption },
  dates: { ...text.caption },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  amount: { ...text.title, color: colors.primary },
  count: { ...text.caption },
  budgetBlock: { gap: spacing.xs, marginTop: spacing.xs },
  budgetHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  budgetLabel: { ...text.caption },
  budgetPercent: { ...text.caption, fontWeight: '600' },
  overText: { color: colors.danger },
  barTrack: {
    height: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
  barFillOver: { backgroundColor: colors.danger },
})
