import { StyleSheet, Text, View } from 'react-native'

import { formatMinor } from '../../../lib/money'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import type { TripSettlement as TripSettlementResult } from './settlement'

/**
 * 旅行結算卡（PROJECT.md §4.2.3「旅行結算」、§4.2.5 分攤）。
 *
 * 顯示兩人各付多少、依分攤各該承擔多少，最後給出「誰欠誰」。
 * 結算規則全部在 settlement.ts 的純函式，這裡只排版。
 */

interface TripSettlementProps {
  readonly settlement: TripSettlementResult
  readonly settlementCurrency: string
  /** 顯示名稱（自訂名稱或「我／對方」）；不傳就沿用預設字眼。 */
  readonly viewerLabel?: string
  readonly partnerLabel?: string
}

export function TripSettlement({
  settlement,
  settlementCurrency,
  viewerLabel = '我',
  partnerLabel = '對方',
}: TripSettlementProps) {
  const net = settlement.netMinor
  const settled = net === 0

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>旅行結算</Text>
        <Text style={styles.subtitle}>依分攤比例計算，尾數歸付款人。</Text>
      </View>

      <View style={styles.grid}>
        <View style={styles.gridItem}>
          <Text style={styles.gridLabel}>{viewerLabel}付了</Text>
          <Text style={styles.gridValue}>
            {formatMinor(settlement.paidByMeMinor, settlementCurrency)}
          </Text>
        </View>
        <View style={styles.gridItem}>
          <Text style={styles.gridLabel}>{partnerLabel}付了</Text>
          <Text style={styles.gridValue}>
            {formatMinor(settlement.paidByOtherMinor, settlementCurrency)}
          </Text>
        </View>
        <View style={styles.gridItem}>
          <Text style={styles.gridLabel}>{viewerLabel}份額</Text>
          <Text style={styles.gridValue}>
            {formatMinor(settlement.myShareMinor, settlementCurrency)}
          </Text>
        </View>
        <View style={styles.gridItem}>
          <Text style={styles.gridLabel}>{partnerLabel}份額</Text>
          <Text style={styles.gridValue}>
            {formatMinor(settlement.otherShareMinor, settlementCurrency)}
          </Text>
        </View>
      </View>

      <View style={[styles.result, settled ? styles.resultSettled : null]}>
        {settled ? (
          <Text style={styles.resultSettledText}>兩清，不用找數。</Text>
        ) : net > 0 ? (
          <Text style={[styles.resultText, styles.resultPositive]}>
            {partnerLabel}應給{viewerLabel} {formatMinor(net, settlementCurrency)}
          </Text>
        ) : (
          <Text style={[styles.resultText, styles.resultNegative]}>
            {viewerLabel}應給{partnerLabel} {formatMinor(-net, settlementCurrency)}
          </Text>
        )}
      </View>

      <Text style={styles.hint}>
        只計入已確認的支出；轉帳與 OCR 未確認不列入。兩人合計一定會等於旅行總額。
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  header: { gap: spacing.xs },
  title: { ...text.title },
  subtitle: { ...text.caption },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md },
  gridItem: { width: '50%', gap: spacing.xs },
  gridLabel: { ...text.caption },
  gridValue: { ...text.bodyLarge, fontWeight: '600' },
  result: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
  },
  resultSettled: { backgroundColor: colors.surfaceMuted },
  resultText: { ...text.bodyLarge, fontWeight: '700' },
  resultPositive: { color: colors.success },
  resultNegative: { color: colors.danger },
  resultSettledText: { ...text.bodyLarge, fontWeight: '600', color: colors.textMuted },
  hint: { ...text.caption },
})
