import { Pressable, StyleSheet, Text, View } from 'react-native'

import type { Wallet } from '../../../../data/repos/types'
import type { Minor } from '../../../../lib/money'
import { colors } from '../../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../../ui/tokens/spacing'
import { text } from '../../../../ui/tokens/typography'
import { formatMoney, walletTypeLabel } from '../format'

/**
 * 錢包列（PROJECT.md §4.2.2「錢包」、§7.3-2、§7.3-6）。
 *
 * 餘額由 lib/ledger/balance.ts 的 walletBalanceMinor 算好（期初 + 所有交易），
 * 這裡只負責顯示；**不提供「直接填餘額」的入口**，因為那會讓帳目與餘額對不上。
 * 「對帳」不是改餘額：它開一個表單，把實際與計算的差額記成一筆調整分錄（§7.3-3）。
 *
 * 歸檔（不是刪除）：已歸檔的錢包以淡色顯示並標「已歸檔」，
 * 仍保留歷史交易與餘額；列右側可隨時取消歸檔（§7.3-6）。
 * 新增交易的下拉由 select.activeWallets 排除歸檔錢包。
 */

interface WalletRowProps {
  readonly wallet: Wallet
  readonly balanceMinor: Minor
  readonly onPress: (wallet: Wallet) => void
  /** 對帳：開調整分錄表單（§7.3-3）。餘額本身仍由交易推導，不會被直接改寫。 */
  readonly onReconcile: (wallet: Wallet) => void
  readonly onToggleArchived: (wallet: Wallet) => void
  /** 這個錢包正在歸檔／取消歸檔（顯示「處理中…」）。 */
  readonly archivedBusy?: boolean
  /** 任何錢包正在歸檔時，暫停其他列的歸檔按鈕，避免同時送出。 */
  readonly archiveDisabled?: boolean
}

export function WalletRow({
  wallet,
  balanceMinor,
  onPress,
  onReconcile,
  onToggleArchived,
  archivedBusy = false,
  archiveDisabled = false,
}: WalletRowProps) {
  const actionDisabled = archivedBusy || archiveDisabled

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${wallet.name}，${walletTypeLabel(wallet.type)}，餘額 ${formatMoney(
          balanceMinor,
          wallet.currency,
        )}${wallet.archived ? '，已歸檔' : ''}`}
        hitSlop={hitSlop}
        onPress={() => onPress(wallet)}
        style={({ pressed }) => [
          styles.main,
          wallet.archived ? styles.archivedMain : null,
          pressed ? styles.pressed : null,
        ]}
      >
        <View style={styles.info}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{wallet.name}</Text>
            {wallet.archived ? (
              <View style={styles.archivedBadge}>
                <Text style={styles.archivedLabel}>已歸檔</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.meta}>
            {walletTypeLabel(wallet.type)}・{wallet.currency}
          </Text>
        </View>
        <Text style={[styles.balance, balanceMinor < 0 ? styles.negative : null]}>
          {formatMoney(balanceMinor, wallet.currency)}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`對帳 ${wallet.name}`}
        hitSlop={hitSlop}
        onPress={() => onReconcile(wallet)}
        style={({ pressed }) => [styles.reconcileButton, pressed ? styles.pressed : null]}
      >
        <Text style={styles.reconcileLabel}>對帳</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          wallet.archived ? `取消歸檔 ${wallet.name}` : `歸檔 ${wallet.name}`
        }
        accessibilityState={{ disabled: actionDisabled, busy: archivedBusy }}
        disabled={actionDisabled}
        hitSlop={hitSlop}
        onPress={() => onToggleArchived(wallet)}
        style={({ pressed }) => [
          styles.archiveButton,
          pressed && !actionDisabled ? styles.pressed : null,
          actionDisabled ? styles.archiveButtonBusy : null,
        ]}
      >
        <Text style={styles.archiveLabel}>
          {archivedBusy ? '處理中…' : wallet.archived ? '取消歸檔' : '歸檔'}
        </Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  archivedMain: { opacity: 0.55 },
  pressed: { opacity: 0.7 },
  info: { flex: 1, gap: spacing.xs },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  name: { ...text.bodyLarge, fontWeight: '600' },
  meta: { ...text.caption },
  balance: { ...text.bodyLarge, fontWeight: '700' },
  negative: { color: colors.danger },
  archivedBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
  },
  archivedLabel: { ...text.caption, fontWeight: '600' },
  archiveButton: {
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
  },
  archiveButtonBusy: { opacity: 0.6 },
  archiveLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  reconcileButton: {
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  reconcileLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
})
