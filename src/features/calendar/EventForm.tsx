import { useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'

import type { Attachment, CalendarEvent, NewCalendarEvent } from '../../data/repos/types'
import { Button } from '../../ui/components/Button'
import { TextField } from '../../ui/components/TextField'
import { colors } from '../../ui/tokens/colors'
import { radius, spacing } from '../../ui/tokens/spacing'
import { text } from '../../ui/tokens/typography'
import { AttachmentStrip, StagedPhotoStrip } from './attachments/AttachmentStrip'
import { DateTimeField } from '../../ui/components/DateTimeField'
import { compressForUpload } from './attachments/compress'
import { attachmentErrorMessage } from './attachments/errors'
import { pickFromCamera, pickFromLibrary } from './attachments/pickImage'
import type { StagedPhoto } from './attachments/types'
import { useEventAttachments } from './attachments/useEventAttachments'
import { ChoiceChips, MultiChoiceChips } from './components/ChoiceChips'
import { formatDayHeading } from './format'
import { weekdayOfDateKey } from './monthGrid'
import {
  RECURRENCE_END_OPTIONS,
  RECURRENCE_OPTIONS,
  WEEKDAY_OPTIONS,
  recurrenceUnitLabel,
} from './options'
import type {
  EventDraft,
  EventDraftErrors,
  EventDraftField,
  RecurrenceChoice,
  RecurrenceEndMode,
} from './types'
import { parseDateInput, validateEventDraft } from './validation'

/**
 * 新增／編輯事件表單（PROJECT.md §4.1「建立事件」「兩種輸入方式」「一鍵重複」「附件」）。
 *
 * 刻意用 TextField 手動輸入日期與時間（YYYY-MM-DD、HH:MM）：
 * 專案不引入日期選擇器套件（不得新增第三方依賴），所以格式驗證與
 * 中文錯誤訊息都在這一層與 validation.ts 完成，不靜默失敗。
 *
 * 相片附件（§6.12 方案 B）：
 * - 新增時可先選相片「暫存」在表單（顯示縮圖、可移除），尚未上傳。
 * - 按「儲存」的順序固定是：先建立／更新事件 → 再逐張壓縮上傳。
 *   任何一張失敗都**不回滾事件**，訊息明確寫「事件已建立，但第 N 張相片上傳失敗」；
 *   成功的相片會從待上傳清單移除，剩下的可以再按一次「儲存」補上
 *   （父層的 onSubmit 對同一個表單是冪等的：第二次起改用 update，不會重複建立事件）。
 * - 編輯既有事件時，縮圖只在表單開啟後才載入；點縮圖看大圖，可新增或移除。
 *
 * 刪除按鈕只在編輯模式出現；「只刪這一天」只對重複事件顯示
 * （PROJECT.md §4.1：必須區分「只刪這一次」與「刪除全部」）。
 */

export interface EventFormDeleteActions {
  readonly busy: boolean
  readonly isRecurring: boolean
  readonly occurrenceDate: string
  readonly onDeleteSeries: () => void
  readonly onDeleteOccurrence: () => void
}

interface EventFormProps {
  readonly mode: 'create' | 'edit'
  /** 編輯模式的事件 id；新增模式為 null。附件縮圖只在有 id 且表單開啟時載入。 */
  readonly eventId: string | null
  readonly initialDraft: EventDraft
  readonly submitting: boolean
  readonly serverError: string | null
  readonly onCancel: () => void
  /**
   * 建立或更新事件。父層負責 repo 呼叫與錯誤顯示，成功回傳事件、失敗回傳 null。
   * 同一個表單可被多次呼叫：第一次是 create，之後是 update（避免重複建立）。
   */
  readonly onSubmit: (input: NewCalendarEvent) => Promise<CalendarEvent | null>
  /** 所有欄位與相片都完成後關閉表單（父層負責關閉＋重新整理）。 */
  readonly onSaved: () => void
  readonly deleteActions?: EventFormDeleteActions
}

/**
 * 改一個欄位時，順便清掉「因它而起」的舊錯誤，
 * 避免使用者已修正卻還看到過期紅字。
 */
const RELATED_ERROR_FIELDS: Partial<Record<EventDraftField, readonly EventDraftField[]>> = {
  startsOn: ['startsOn', 'endsOn', 'until'],
  startsAt: ['startsAt', 'endsAt', 'endsOn'],
  endsOn: ['endsOn', 'endsAt'],
  endsAt: ['endsAt'],
}

interface UploadProgress {
  readonly current: number
  readonly total: number
}

export function EventForm({
  mode,
  eventId,
  initialDraft,
  submitting,
  serverError,
  onCancel,
  onSubmit,
  onSaved,
  deleteActions,
}: EventFormProps) {
  const [draft, setDraft] = useState<EventDraft>(initialDraft)
  const [errors, setErrors] = useState<EventDraftErrors>({})

  // 相片附件狀態
  const [staged, setStaged] = useState<readonly StagedPhoto[]>([])
  const [uploadedCount, setUploadedCount] = useState(0)
  const [uploading, setUploading] = useState<UploadProgress | null>(null)
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)

  const photoSequence = useRef(0)
  const submitLock = useRef(false)

  /**
   * 縮圖只在編輯模式、且表單已開啟時載入（lazy）。
   * 新增模式還沒有 eventId，所以不查任何附件。
   */
  const attachmentEventIds = useMemo(
    () => (mode === 'edit' && eventId !== null ? [eventId] : []),
    [mode, eventId],
  )
  const attachments = useEventAttachments(attachmentEventIds)

  const isUploading = uploading !== null
  const isBusy =
    submitting || (deleteActions?.busy ?? false) || isUploading || removingId !== null

  function clearErrors(fields: readonly EventDraftField[]) {
    setErrors((previous) => {
      let changed = false
      const next: EventDraftErrors = { ...previous }
      for (const field of fields) {
        if (next[field] !== undefined) {
          delete next[field]
          changed = true
        }
      }
      return changed ? next : previous
    })
  }

  function updateField<K extends keyof EventDraft>(field: K, value: EventDraft[K]) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    clearErrors([field, ...(RELATED_ERROR_FIELDS[field] ?? [])])
  }

  function handleRecurrenceChange(next: RecurrenceChoice) {
    setDraft((previous) => {
      if (next === 'weekly' && previous.byWeekday.length === 0) {
        const startsOn = parseDateInput(previous.startsOn)
        return {
          ...previous,
          recurrence: next,
          byWeekday: [startsOn === null ? 1 : weekdayOfDateKey(startsOn)],
        }
      }
      return { ...previous, recurrence: next }
    })
    clearErrors(['recurrence', 'interval', 'byWeekday', 'until', 'count'])
  }

  function handleEndModeChange(next: RecurrenceEndMode) {
    updateField('endMode', next)
    clearErrors(['until', 'count'])
  }

  function handleWeekdayToggle(weekday: number) {
    setDraft((previous) => {
      const selected = previous.byWeekday.includes(weekday)
      return {
        ...previous,
        byWeekday: selected
          ? previous.byWeekday.filter((value) => value !== weekday)
          : [...previous.byWeekday, weekday],
      }
    })
    clearErrors(['byWeekday'])
  }

  // -------------------------------------------------------------------------
  // 相片暫存（尚未上傳）
  // -------------------------------------------------------------------------

  async function handlePick(source: 'camera' | 'library') {
    if (isBusy) return

    setPickError(null)
    const result = source === 'camera' ? await pickFromCamera() : await pickFromLibrary()

    if (!result.ok) {
      // 使用者自己按取消不是錯誤，不跳紅字。
      if (result.reason !== 'cancelled') setPickError(result.message)
      return
    }

    photoSequence.current += 1
    setStaged((previous) => [
      ...previous,
      { id: `staged-${photoSequence.current}`, uri: result.image.uri },
    ])
  }

  function handleRemoveStaged(photoId: string) {
    if (isBusy) return
    setStaged((previous) => previous.filter((photo) => photo.id !== photoId))
  }

  // -------------------------------------------------------------------------
  // 已上傳附件的移除（編輯模式）
  // -------------------------------------------------------------------------

  function confirmRemoveAttachment(attachment: Attachment) {
    if (isBusy) return

    Alert.alert(
      '移除相片',
      '這張相片會從事件中移除（雲端的壓縮版也會刪除），無法復原。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '移除',
          style: 'destructive',
          onPress: () => {
            void removeAttachment(attachment)
          },
        },
      ],
    )
  }

  async function removeAttachment(attachment: Attachment): Promise<void> {
    setRemovingId(attachment.id)
    setAttachmentNotice(null)

    try {
      await attachments.remove(attachment)
    } catch (caught) {
      setAttachmentNotice(`移除相片失敗：${attachmentErrorMessage(caught)}`)
    } finally {
      setRemovingId(null)
    }
  }

  // -------------------------------------------------------------------------
  // 儲存：先事件，再逐張上傳（失敗不回滾）
  // -------------------------------------------------------------------------

  async function runSubmit(): Promise<void> {
    if (submitLock.current || isBusy) return
    submitLock.current = true

    try {
      const result = validateEventDraft(draft)
      if (!result.ok) {
        setErrors(result.errors)
        return
      }

      setErrors({})
      setAttachmentNotice(null)
      setPickError(null)

      let saved: CalendarEvent | null = null
      try {
        saved = await onSubmit(result.input)
      } catch (caught) {
        setAttachmentNotice(`儲存失敗：${attachmentErrorMessage(caught)}`)
        return
      }
      if (saved === null) return

      if (staged.length === 0) {
        onSaved()
        return
      }

      // 先建立事件再上傳；任何一張失敗都保留已建立的事件與已上傳的相片。
      const pending = [...staged]
      const total = uploadedCount + staged.length
      let uploaded = uploadedCount

      while (pending.length > 0) {
        const photo = pending[0]
        if (photo === undefined) break

        setUploading({ current: uploaded + 1, total })

        try {
          const compressed = await compressForUpload(photo.uri)
          await attachments.upload(saved.id, compressed)
        } catch (caught) {
          setStaged(pending)
          setUploading(null)
          setAttachmentNotice(
            `${mode === 'create' ? '事件已建立' : '事件已儲存'}，但第 ${
              uploaded + 1
            } 張相片上傳失敗：${attachmentErrorMessage(caught)}`,
          )
          return
        }

        pending.shift()
        uploaded += 1
        setStaged([...pending])
        setUploadedCount(uploaded)
      }

      setUploading(null)
      onSaved()
    } finally {
      submitLock.current = false
    }
  }

  function handleSubmit() {
    void runSubmit()
  }

  /** 仍有相片未上傳時，關閉前先確認，避免使用者以為存好了。 */
  function handleCancel() {
    if (isBusy) return

    if (staged.length === 0) {
      onCancel()
      return
    }

    Alert.alert(
      '有相片尚未上傳',
      `還有 ${staged.length} 張相片未上傳，關閉後這些相片不會保存。`,
      [
        { text: '繼續編輯', style: 'cancel' },
        { text: '放棄並關閉', style: 'destructive', onPress: onCancel },
      ],
    )
  }

  const existingAttachments =
    eventId === null ? [] : attachments.attachmentsFor(eventId)

  // ---- 下滑關閉（2026-12-03）----
  // 曾嘗試用 react-native-gesture-handler 的 Gesture 物件 API，但在這個環境
  // 執行時匯出不到 Gesture 造成白屏，已回退成 PanResponder。
  // 目前行為：標題區可拖；內容區的拖動仍會被系統捲動吃掉（待解）。
  const { height: windowHeight } = useWindowDimensions()
  const translateY = useRef(new Animated.Value(0)).current

  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel

  /** 表單內容的捲動位置（只有最頂才允許下拉關閉）。 */
  const scrollYRef = useRef(0)

  const [draggingSheet, setDraggingSheet] = useState(false)
  const draggingRef = useRef(false)
  const closingRef = useRef(false)
  const startedAtTopRef = useRef(false)

  const panGesture = useMemo(
    () =>
      PanResponder.create({
        // 用 Capture 才能比內層 ScrollView 先拿到手勢；再用 scrollY 把關。
        onMoveShouldSetPanResponderCapture: (_event, gesture) =>
          scrollYRef.current <= 0 && gesture.dy > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          if (gesture.dy > 0) translateY.setValue(gesture.dy)
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy > 80 || gesture.vy > 0.6) {
            closingRef.current = true
            draggingRef.current = false
            setDraggingSheet(false)
            Animated.timing(translateY, {
              toValue: windowHeight,
              duration: 180,
              useNativeDriver: true,
            }).start(() => onCancelRef.current())
            return
          }
          Animated.spring(translateY, {
            toValue: 0,
            bounciness: 0,
            useNativeDriver: true,
          }).start()
          draggingRef.current = false
          setDraggingSheet(false)
        },
        onPanResponderTerminate: () => {
          if (closingRef.current) return
          Animated.spring(translateY, {
            toValue: 0,
            bounciness: 0,
            useNativeDriver: true,
          }).start()
          draggingRef.current = false
          setDraggingSheet(false)
        },
      }),
    [translateY, windowHeight],
  )

  const backdropOpacity = translateY.interpolate({
    inputRange: [0, Math.max(1, windowHeight * 0.6)],
    outputRange: [0.35, 0],
    extrapolate: 'clamp',
  })

  return (
    <Modal visible animationType="slide" transparent onRequestClose={handleCancel}>
      <View style={styles.modalRoot}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]} />
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="關閉表單"
          onPress={handleCancel}
        />
          <Animated.View style={[styles.sheet, { transform: [{ translateY }] }]}>
            <View style={styles.dragArea} accessibilityLabel="向下滑動可關閉表單">
              <View style={styles.grabber} />
              <Text style={styles.title}>{mode === 'edit' ? '編輯事件' : '新增事件'}</Text>
              {__DEV__ ? <Text style={styles.headerHint}>build 0.19</Text> : null}
              {mode === 'edit' && deleteActions?.isRecurring === true ? (
                <Text style={styles.headerHint}>這是重複事件：儲存會套用到整個系列。</Text>
              ) : null}
            </View>
          <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              scrollEventThrottle={16}
              bounces={false}
              overScrollMode="never"
              directionalLockEnabled
              scrollEnabled={!draggingSheet}
              {...panGesture.panHandlers}
              onScroll={(event) => {
                scrollYRef.current = Math.max(0, event.nativeEvent.contentOffset.y)
              }}
            >
          {serverError !== null ? (
            <View style={styles.serverError}>
              <Text style={styles.serverErrorText}>{serverError}</Text>
            </View>
          ) : null}

          <View style={styles.form}>
            <TextField
              label="標題（必填）"
              value={draft.title}
              onChangeText={(value) => updateField('title', value)}
              placeholder="例：看電影"
              error={errors.title ?? null}
            />

            <TextField
              label="備註"
              value={draft.notes}
              onChangeText={(value) => updateField('notes', value)}
              placeholder="例：記得帶會員卡"
              multiline
              numberOfLines={4}
              error={errors.notes ?? null}
            />

            <View style={styles.row}>
              <View style={styles.half}>
                <DateTimeField
                  label="起始日期（必填）"
                  mode="date"
                  value={draft.startsOn}
                  onChange={(value) => updateField('startsOn', value)}
                  error={errors.startsOn ?? null}
                />
              </View>
              <View style={styles.half}>
                <DateTimeField
                  label="起始時間"
                  mode="time"
                  value={draft.startsAt}
                  onChange={(value) => updateField('startsAt', value)}
                  onClear={() => updateField('startsAt', '')}
                  clearLabel="設為全日"
                  hint="留空＝全日"
                  error={errors.startsAt ?? null}
                />
              </View>
            </View>

            <View style={styles.row}>
              <View style={styles.half}>
                <DateTimeField
                  label="結束日期"
                  mode="date"
                  value={draft.endsOn}
                  onChange={(value) => updateField('endsOn', value)}
                  onClear={() => updateField('endsOn', '')}
                  clearLabel="設為同一天"
                  hint="留空＝同一天"
                  error={errors.endsOn ?? null}
                />
              </View>
              <View style={styles.half}>
                <DateTimeField
                  label="結束時間"
                  mode="time"
                  value={draft.endsAt}
                  onChange={(value) => updateField('endsAt', value)}
                  onClear={() => updateField('endsAt', '')}
                  clearLabel="不指定"
                  hint="留空＝不指定"
                  error={errors.endsAt ?? null}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>重複</Text>
              <ChoiceChips
                options={RECURRENCE_OPTIONS}
                value={draft.recurrence}
                onChange={handleRecurrenceChange}
                disabled={isBusy}
              />
            </View>

            {draft.recurrence !== 'none' ? (
              <View style={styles.fieldGroup}>
                <TextField
                  label={`間隔（每 N ${recurrenceUnitLabel(draft.recurrence)}）`}
                  value={draft.interval}
                  onChangeText={(value) => updateField('interval', value)}
                  placeholder="1"
                  keyboardType="number-pad"
                  maxLength={3}
                  error={errors.interval ?? null}
                />

                {draft.recurrence === 'weekly' ? (
                  <View style={styles.subGroup}>
                    <Text style={styles.fieldLabel}>重複星期（可多選）</Text>
                    <MultiChoiceChips
                      options={WEEKDAY_OPTIONS}
                      values={draft.byWeekday}
                      onToggle={handleWeekdayToggle}
                      disabled={isBusy}
                    />
                    {errors.byWeekday !== undefined ? (
                      <Text style={styles.error}>{errors.byWeekday}</Text>
                    ) : null}
                  </View>
                ) : null}

                <View style={styles.subGroup}>
                  <Text style={styles.fieldLabel}>重複終止</Text>
                  <ChoiceChips
                    options={RECURRENCE_END_OPTIONS}
                    value={draft.endMode}
                    onChange={handleEndModeChange}
                    disabled={isBusy}
                  />

                  {draft.endMode === 'until' ? (
                    <DateTimeField
                      label="結束日期（含當日）"
                      mode="date"
                      value={draft.until}
                      onChange={(value) => updateField('until', value)}
                      error={errors.until ?? null}
                    />
                  ) : null}

                  {draft.endMode === 'count' ? (
                    <TextField
                      label="重複次數"
                      value={draft.count}
                      onChangeText={(value) => updateField('count', value)}
                      placeholder="10"
                      keyboardType="number-pad"
                      maxLength={4}
                      error={errors.count ?? null}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            <View style={[styles.fieldGroup, styles.photoSection]}>
              <Text style={styles.fieldLabel}>相片附件</Text>
              <Text style={styles.sectionHint}>
                原圖只留在這部手機；上傳的是壓縮版（最長邊 1600px），另一半打開事件時才下載。
              </Text>

              {mode === 'edit' ? (
                <AttachmentStrip
                  attachments={existingAttachments}
                  loading={
                    attachments.status === 'loading' || attachments.status === 'idle'
                  }
                  error={attachments.error}
                  urlFor={attachments.urlFor}
                  isUrlLoading={attachments.isUrlLoading}
                  urlErrorFor={attachments.urlErrorFor}
                  ensureUrl={attachments.ensureUrl}
                  onRetryLoad={attachments.reload}
                  onRemove={confirmRemoveAttachment}
                  removingId={removingId}
                  disabled={isBusy}
                />
              ) : null}

              <View style={styles.photoActions}>
                <Button
                  label="拍照"
                  variant="secondary"
                  onPress={() => {
                    void handlePick('camera')
                  }}
                  disabled={isBusy}
                  style={styles.actionButton}
                />
                <Button
                  label="從相簿選"
                  variant="secondary"
                  onPress={() => {
                    void handlePick('library')
                  }}
                  disabled={isBusy}
                  style={styles.actionButton}
                />
              </View>

              {mode === 'create' ? (
                <Text style={styles.sectionHint}>
                  相片會先暫存在表單；按「儲存」時先建立事件，再逐張上傳。
                </Text>
              ) : null}

              {staged.length > 0 ? (
                <View style={styles.subGroup}>
                  <Text style={styles.fieldLabel}>待上傳（{staged.length} 張）</Text>
                  <StagedPhotoStrip
                    photos={staged}
                    onRemove={handleRemoveStaged}
                    disabled={isBusy}
                  />
                </View>
              ) : null}

              {uploadedCount > 0 ? (
                <Text style={styles.sectionHint}>
                  已上傳 {uploadedCount} 張相片；再按「儲存」會補上其餘未上傳的相片。
                </Text>
              ) : null}

              {uploading !== null ? (
                <View style={styles.progressRow}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.progressText}>
                    正在上傳第 {uploading.current}／{uploading.total} 張相片…
                  </Text>
                </View>
              ) : null}

              {pickError !== null ? <Text style={styles.error}>{pickError}</Text> : null}

              {attachmentNotice !== null ? (
                <View style={styles.serverError}>
                  <Text style={styles.serverErrorText}>{attachmentNotice}</Text>
                </View>
              ) : null}
            </View>
          </View>

          <View style={styles.actions}>
            <Button
              label="取消"
              variant="secondary"
              onPress={handleCancel}
              disabled={isBusy}
              style={styles.actionButton}
            />
            <Button
              label="儲存"
              onPress={handleSubmit}
              loading={submitting || isUploading}
              disabled={isBusy}
              style={styles.actionButton}
            />
          </View>

          {deleteActions !== undefined ? (
            <View style={styles.dangerSection}>
              <Text style={styles.sectionLabel}>刪除</Text>
              <Text style={styles.sectionHint}>
                {deleteActions.isRecurring
                  ? '重複事件可以刪除整個系列，或只取消其中一天。'
                  : '刪除後這個事件會從兩人的日曆移除。'}
              </Text>

              <Button
                label="刪除整個系列"
                variant="danger"
                onPress={deleteActions.onDeleteSeries}
                disabled={isBusy}
              />

              {deleteActions.isRecurring ? (
                <Button
                  label="只刪這一天"
                  variant="danger"
                  onPress={deleteActions.onDeleteOccurrence}
                  disabled={isBusy}
                />
              ) : null}

              {deleteActions.isRecurring ? (
                <Text style={styles.sectionHint}>
                  只取消 {formatDayHeading(deleteActions.occurrenceDate)} 這一次發生，其他日期不受影響。
                </Text>
              ) : null}
            </View>
          ) : null}
            </ScrollView>
          </KeyboardAvoidingView>
          </Animated.View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl },
  modalRoot: { flex: 1, backgroundColor: 'transparent' },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000',
  },
  sheet: {
    flex: 1,
    marginTop: spacing.xxxl,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.background,
  },
  grabberWrap: {
    height: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  dragArea: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.background,
  },
  grabber: {
    width: 40,
    height: 4,
    marginBottom: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.border,
  },
  header: { gap: spacing.xs, paddingTop: spacing.lg, paddingBottom: spacing.lg },
  title: { ...text.heading },
  headerHint: { ...text.caption },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
  form: { gap: spacing.lg },
  row: { flexDirection: 'row', gap: spacing.md },
  half: { flex: 1 },
  fieldGroup: { gap: spacing.sm },
  subGroup: { gap: spacing.sm, paddingLeft: spacing.md },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  error: { ...text.caption, color: colors.danger },
  photoSection: {
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  photoActions: { flexDirection: 'row', gap: spacing.md },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  progressText: { ...text.caption },
  actions: { flexDirection: 'row', gap: spacing.md, paddingTop: spacing.xl },
  actionButton: { flex: 1 },
  dangerSection: {
    gap: spacing.md,
    marginTop: spacing.xl,
    paddingTop: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  sectionLabel: { ...text.title, color: colors.danger },
  sectionHint: { ...text.caption },
})
