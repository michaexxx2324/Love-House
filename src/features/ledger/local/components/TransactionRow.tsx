import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Transaction } from '../../../../data/repos/types'
import { colors } from '../../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import { attributionLabel, formatTransactionAmount, transactionKindLabel } from '../format'

/**
 * 交易列（PROJECT.md §4.2.2「交易列表」、§4.2.5「共同／私人標記」、
 * §7.3-3「事後微調」）。
 *
 * 整列可點：由畫面決定這筆能不能編輯（對方帳本／旅行帳本會另外提示），
 * 這裡只負責把「點下去」交給呼叫方，不自己判斷權限。
 *
 * 共同交易只存一筆、兩邊各自按分攤計算（§7.3-13），所以這裡顯示的是
 * **付款人看到的那一筆**（金額是原金額，不是我的份額）；我的份額在摘要卡。
 *
 * `categoryName` 可能是 null：對方記的共同交易，其分類屬於對方的私人帳本，
 * 我看不到名稱（§4.2.8）。這種情況退回顯示交易類型，不假裝叫「未分類」。
 */

interface TransactionRowProps {
  readonly transaction: Transaction
  readonly categoryName: string | null
  readonly walletName: string
  readonly onPress: (transaction: Transaction) => void
}

export function TransactionRow({
  transaction,
  categoryName,
  walletName,
  onPress,
}: TransactionRowProps) {
  const isTransfer = transaction.kind === 'transfer'
  const title = isTransfer
    ? transactionKindLabel(transaction.kind)
    : (categoryName ?? transactionKindLabel(transaction.kind))
  const amountColor =
    transaction.kind === 'expense'
      ? colors.danger
      : transaction.kind === 'income'
        ? colors.success
        : colors.text

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}，${walletName}，${formatTransactionAmount(transaction)}`}
      hitSlop={hitSlop}
      onPress={() => onPress(transaction)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.info}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          <Badge
            label={attributionLabel(transaction.attribution)}
            tone={transaction.attribution === 'shared' ? 'primary' : 'muted'}
          />
          {transaction.ocrStatus === 'recognized' ? (
            <Badge label="未確認" tone="warning" />
          ) : null}
        </View>
        <Text style={styles.meta} numberOfLines={2}>
          {walletName}
          {transaction.note === null || transaction.note.trim().length === 0
            ? ''
            : `・${transaction.note.trim()}`}
        </Text>
      </View>
      <Text style={[styles.amount, { color: amountColor }]}>
        {formatTransactionAmount(transaction)}
      </Text>
    </Pressable>
  )
}

type BadgeTone = 'primary' | 'muted' | 'warning'

interface BadgeProps {
  readonly label: string
  readonly tone: BadgeTone
}

function Badge({ label, tone }: BadgeProps) {
  return (
    <View style={[styles.badge, badgeStyles[tone].container]}>
      <Text style={[styles.badgeLabel, badgeStyles[tone].label]}>{label}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  pressed: { opacity: 0.7 },
  info: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' },
  title: { ...text.body, fontWeight: '600' },
  meta: { ...text.caption },
  amount: { ...text.bodyLarge, fontWeight: '700' },
  badge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  badgeLabel: { fontSize: 11, lineHeight: 15, fontWeight: '700' },
})

const badgeStyles: Record<BadgeTone, { container: { backgroundColor: string }; label: { color: string } }> = {
  primary: {
    container: { backgroundColor: colors.primarySoft },
    label: { color: colors.primary },
  },
  muted: {
    container: { backgroundColor: colors.surfaceMuted },
    label: { color: colors.textMuted },
  },
  warning: {
    container: { backgroundColor: colors.surfaceMuted },
    label: { color: colors.warning },
  },
}
