import type { ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'

import { colors } from '../tokens/colors'
import { hitSlop, radius, spacing } from '../tokens/spacing'
import { text } from '../tokens/typography'

/**
 * 底部抽屜式表單外框（比照日曆 EventForm 的呈現，2026-12-03）。
 *
 * 2026-12-04 從 features/ledger/local/components 移到 ui/components：
 * 生活模組（M4.1 待辦）也要用同一個外框，而 §8 架構紀律 1 規定
 * features/* 不得互相 import，共用 UI 就該下沉到 ui/。
 *
 * 刻意不做「整頁下拉關閉」：§6.13 已定案在這個 Expo Go + RN 組合下放棄該手勢，
 * 只用三種可靠方式關閉——右上 ✕、點背景、底部的「取消」。
 */

interface SheetModalProps {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  readonly children: ReactNode
  /** 固定在底部的按鈕列（通常放取消／儲存）；內容捲動時不會被推走 */
  readonly footer?: ReactNode
  /** 寫入中：擋掉背景點擊與關閉，避免關到一半的半成品 */
  readonly busy?: boolean
}

export function SheetModal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  busy = false,
}: SheetModalProps) {
  function handleClose() {
    if (busy) return
    onClose()
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={handleClose}>
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="關閉表單"
          onPress={handleClose}
        />
        <KeyboardAvoidingView
          style={styles.sheetWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.headerText}>
                <Text style={styles.title}>{title}</Text>
                {subtitle === undefined ? null : (
                  <Text style={styles.subtitle}>{subtitle}</Text>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="關閉"
                hitSlop={hitSlop}
                onPress={handleClose}
                disabled={busy}
                style={styles.closeButton}
              >
                <Text style={styles.closeLabel}>✕</Text>
              </Pressable>
            </View>

            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>

            {footer === undefined ? null : <View style={styles.footer}>{footer}</View>}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheetWrap: { flex: 1, marginTop: spacing.xxxl },
  sheet: {
    flex: 1,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerText: { flex: 1, gap: spacing.xs },
  title: { ...text.title },
  subtitle: { ...text.caption },
  closeButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
  },
  closeLabel: { ...text.body, color: colors.textMuted, fontWeight: '700' },
  body: { flex: 1 },
  bodyContent: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
})
