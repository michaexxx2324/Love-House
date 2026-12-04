import { StyleSheet, Text, View } from 'react-native'

import type { Minor } from '../../../../lib/money'
import { colors } from '../../../../ui/tokens/colors'
import { spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import { formatMoney } from '../format'

/**
 * 「標籤｜金額」的一列（共同支出區塊用）。
 *
 * 數字一律經 formatMinor（formatMoney），不在這裡做任何加減或除以 100。
 */

interface MoneyRowProps {
  readonly label: string
  readonly amountMinor: Minor
  readonly currency: string
  readonly note?: string
  readonly strong?: boolean
}

export function MoneyRow({ label, amountMinor, currency, note, strong = false }: MoneyRowProps) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, strong ? styles.labelStrong : null]}>
        {label}
        {note === undefined ? '' : `（${note}）`}
      </Text>
      <Text style={[styles.amount, strong ? styles.amountStrong : null]}>
        {formatMoney(amountMinor, currency)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.md },
  label: { ...text.body, flex: 1 },
  labelStrong: { fontWeight: '700' },
  amount: { ...text.bodyLarge, fontWeight: '600' },
  amountStrong: { ...text.bodyLarge, fontWeight: '700', color: colors.text },
})
