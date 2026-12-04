import { useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Ledger } from '../../../data/repos/types'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './components/ChoiceChips'
import { EmptyState } from './components/EmptyState'
import { SheetModal } from './components/SheetModal'
import { StatusBanner } from './components/StatusBanner'
import {
  EXPORT_RANGE_OPTIONS,
  defaultExportRange,
  presetOfRange,
  rangeForPreset,
  rangeValidationMessage,
} from './exportRange'
import type { ExportRangePreset } from './exportRange'
import { isSharingAvailable, shareCsvFile, writeExportCsv } from './exportFile'
import type { ExportFailureStage } from './exportMessages'
import {
  EMPTY_RANGE_MESSAGE,
  SHARING_UNAVAILABLE_MESSAGE,
  exportFailureMessage,
} from './exportMessages'
import {
  OTHER_CATEGORY_NAME,
  UNKNOWN_LEDGER_NAME,
  UNKNOWN_WALLET_NAME,
  buildExport,
} from './exportRows'
import { formatMoney, todayDateKey } from './format'
import { useExportPreview } from './useExportPreview'

/**
 * 匯出交易紀錄（M3.3 匯出，2026-12-03）。
 *
 * 互動流程：
 * 1. 選範圍：「從」「到」用 ui 的日期滾輪（mode="date"），預設本月 1 號 → 今天；
 *    chips 提供本月／上月／今年／全部。手動改日期後若不符合任何 chip，
 *    chips 全部不選（不假裝還選著）。
 * 2. 預覽：範圍合法才查（個人帳本 + 所有旅行帳本），顯示
 *    「共 N 筆・支出合計 X・收入合計 Y」（我的份額、結算幣別）。
 * 3. 匯出：交易 → ExportRow → buildCsv → 寫 cache 檔 → 系統分享。
 *    分享不可用（Web）時顯示中文說明，不靜默失敗。
 * 4. 成功後**保留視窗**（一致的行為）：顯示成功訊息與檔名，
 *    使用者可以再匯出別的範圍，或自己按「取消」／✕ 關閉。
 *
 * 為什麼匯出中要 disabled + loading：
 * 重複點會同時寫同一個檔名、開兩次分享面板；寫檔與分享都是 await，
 * 用 state 加 ref 雙重鎖，避免連點穿過同一輪 render。
 *
 * 錯誤處理：查詢失敗由 useExportPreview 轉成中文並提供「重試」；
 * 寫檔／分享失敗在這裡用 exportFailureMessage(階段, 錯誤) 轉成中文，
 * 並讓使用者直接再按一次匯出重試（不會自動重試，避免重複寫檔）。
 */

interface ExportSheetProps {
  readonly ledger: Ledger
  /** 預覽合計的顯示幣別（個人帳本的結算幣別；與月結一致） */
  readonly currency: string
  readonly viewerUserId: string
  readonly onClose: () => void
}

type FeedbackTone = 'success' | 'error' | 'notice'

interface Feedback {
  readonly tone: FeedbackTone
  readonly text: string
}

/** chips 的型別：'custom' 代表自訂範圍（不符任何快速選項時全部不選）。 */
type ChipsValue = ExportRangePreset | 'custom'

const FALLBACK_NAME_HINT = `${UNKNOWN_WALLET_NAME}／${OTHER_CATEGORY_NAME}／${UNKNOWN_LEDGER_NAME}`

export function ExportSheet({ ledger, currency, viewerUserId, onClose }: ExportSheetProps) {
  const today = useMemo(() => todayDateKey(), [])
  const [from, setFrom] = useState<string>(() => defaultExportRange(today).from)
  const [to, setTo] = useState<string>(() => defaultExportRange(today).to)
  const [exporting, setExporting] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  /** 連點保護：state 更新是非同步的，ref 立刻生效。 */
  const exportLock = useRef(false)

  const validationError = useMemo(() => rangeValidationMessage(from, to), [from, to])
  const activePreset = useMemo<ExportRangePreset | null>(
    () => presetOfRange({ from, to }, today),
    [from, to, today],
  )

  const preview = useExportPreview({
    ledger,
    from,
    to,
    viewerUserId,
    enabled: validationError === null,
  })

  /** 同一份資料同時算 CSV 列與預覽合計，避免兩個 N 不一致。 */
  const result = useMemo(
    () => (preview.dataset === null ? null : buildExport(preview.dataset)),
    [preview.dataset],
  )

  const rowCount = result?.totals.transactionCount ?? 0
  const canExport =
    validationError === null && preview.status === 'ready' && rowCount > 0 && !exporting

  function clearFeedback() {
    setFeedback((previous) => (previous === null ? previous : null))
  }

  function updateFrom(value: string) {
    setFrom(value)
    clearFeedback()
  }

  function updateTo(value: string) {
    setTo(value)
    clearFeedback()
  }

  function applyPreset(preset: ExportRangePreset) {
    const next = rangeForPreset(preset, today)
    setFrom(next.from)
    setTo(next.to)
    clearFeedback()
  }

  async function runExport(): Promise<void> {
    if (exportLock.current) return
    if (validationError !== null) return
    if (result === null || preview.status !== 'ready') return

    if (result.totals.transactionCount === 0) {
      setFeedback({ tone: 'notice', text: EMPTY_RANGE_MESSAGE })
      return
    }

    exportLock.current = true
    setExporting(true)
    setFeedback(null)

    // 失敗時的階段；分享與寫檔分開，訊息才說得清楚。
    // 先檢查分享是否可用：Web 上寫檔本身也會失敗，先講清楚「這個平台不支援分享」，
    // 比丟一個檔案系統錯誤更接近真正的原因。
    let stage: ExportFailureStage = 'share'

    try {
      const sharingAvailable = await isSharingAvailable()
      if (!sharingAvailable) {
        setFeedback({ tone: 'notice', text: SHARING_UNAVAILABLE_MESSAGE })
        return
      }

      stage = 'write'
      const written = await writeExportCsv(result.rows, from, to)

      stage = 'share'
      await shareCsvFile(written.uri)

      // 刻意不自動關閉：使用者可能還要換範圍再匯一次。
      setFeedback({
        tone: 'success',
        text: `已匯出 ${written.rowCount} 筆交易（${written.fileName}）。可以再選其他範圍匯出，或按「取消」關閉。`,
      })
    } catch (caught) {
      setFeedback({ tone: 'error', text: exportFailureMessage(stage, caught) })
    } finally {
      exportLock.current = false
      setExporting(false)
    }
  }

  const chips: readonly { readonly label: string; readonly value: ChipsValue }[] =
    EXPORT_RANGE_OPTIONS

  const footer = (
    <>
      <Button
        label="取消"
        variant="secondary"
        onPress={onClose}
        disabled={exporting}
        style={styles.flexButton}
      />
      <Button
        label="匯出 CSV"
        onPress={() => {
          void runExport()
        }}
        loading={exporting}
        disabled={!canExport}
        testID="export-submit"
        style={styles.flexButton}
      />
    </>
  )

  return (
    <SheetModal
      title="匯出交易紀錄"
      subtitle={`${ledger.name}＋所有旅行帳本；合計用「我的份額」，以 ${currency} 顯示。`}
      onClose={onClose}
      busy={exporting}
      footer={footer}
    >
      {/* 匯出中整塊內容不可互動：避免匯出到一半又改日期／再按一次。 */}
      <View
        style={[styles.body, exporting ? styles.bodyBusy : null]}
        pointerEvents={exporting ? 'none' : 'auto'}
      >
        <ChoiceChips<ChipsValue>
          options={chips}
          value={activePreset ?? 'custom'}
          onChange={(next) => {
            if (next === 'custom') return
            applyPreset(next)
          }}
          disabled={exporting}
        />

        <View style={styles.dateRow}>
          <View style={styles.dateField}>
            <DateTimeField
              label="從"
              mode="date"
              value={from}
              onChange={updateFrom}
              testID="export-range-from"
            />
          </View>
          <View style={styles.dateField}>
            <DateTimeField
              label="到"
              mode="date"
              value={to}
              onChange={updateTo}
              testID="export-range-to"
            />
          </View>
        </View>

        {validationError === null ? null : (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{validationError}</Text>
          </View>
        )}

        <View style={styles.previewCard}>
          <Text style={styles.previewTitle}>預覽</Text>

          {validationError !== null ? (
            <Text style={styles.previewMuted}>請先修正上面的日期範圍，才會查詢與匯出。</Text>
          ) : preview.status === 'loading' ? (
            <Text style={styles.previewMuted}>查詢交易中…</Text>
          ) : preview.status === 'error' && preview.error !== null ? (
            <StatusBanner message={preview.error} onRetry={preview.reload} />
          ) : result === null ? (
            <Text style={styles.previewMuted}>正在準備預覽…</Text>
          ) : rowCount === 0 ? (
            <EmptyState compact title="沒有可匯出的交易" body={EMPTY_RANGE_MESSAGE} />
          ) : (
            <>
              <Text style={styles.previewLine}>
                {`共 ${rowCount} 筆・支出合計 ${formatMoney(
                  result.totals.expenseMinor,
                  currency,
                )}・收入合計 ${formatMoney(result.totals.incomeMinor, currency)}`}
              </Text>
              <Text style={styles.caption}>
                {`合計＝我的份額（${currency}），只算支出／收入：轉帳兩腿照樣匯出但不計入，OCR 未確認的列也不計入（與月結一致）。跨帳本幣別不同時是名目相加，未換算。`}
              </Text>
            </>
          )}
        </View>

        {preview.status === 'ready' && rowCount > 0 ? (
          <Text style={styles.caption}>
            {`匯出內容含個人帳本與所有旅行帳本；查不到名稱的會標成「${FALLBACK_NAME_HINT}」。單次查詢上限 1000 筆（Supabase 預設），範圍很大時建議先縮小。`}
          </Text>
        ) : null}

        {feedback === null ? null : (
          <View
            style={[
              styles.feedbackBox,
              feedback.tone === 'error'
                ? styles.feedbackError
                : feedback.tone === 'notice'
                  ? styles.feedbackNotice
                  : styles.feedbackSuccess,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                feedback.tone === 'error'
                  ? styles.feedbackErrorText
                  : feedback.tone === 'notice'
                    ? styles.feedbackNoticeText
                    : styles.feedbackSuccessText,
              ]}
            >
              {feedback.text}
            </Text>
          </View>
        )}
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  body: { gap: spacing.lg },
  bodyBusy: { opacity: 0.6 },
  flexButton: { flex: 1 },
  dateRow: { flexDirection: 'row', gap: spacing.md },
  dateField: { flex: 1 },
  errorBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorText: { ...text.caption, color: colors.danger },
  previewCard: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewTitle: { ...text.caption, color: colors.textMuted, fontWeight: '700' },
  previewLine: { ...text.bodyLarge, fontWeight: '600' },
  previewMuted: { ...text.caption },
  caption: { ...text.caption },
  feedbackBox: { padding: spacing.md, borderRadius: radius.md },
  feedbackText: { ...text.caption },
  feedbackSuccess: { backgroundColor: colors.primarySoft },
  feedbackSuccessText: { color: colors.primary },
  feedbackError: { backgroundColor: colors.dangerSoft },
  feedbackErrorText: { color: colors.danger },
  feedbackNotice: { backgroundColor: colors.surfaceMuted },
  feedbackNoticeText: { color: colors.textMuted },
})
