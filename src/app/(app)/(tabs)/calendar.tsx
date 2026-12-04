import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Animated,
  Modal,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import type { ScrollViewInstance } from 'react-native'

import type { CalendarEvent, NewCalendarEvent } from '../../../data/repos/types'
import { calendarEventRepo } from '../../../data/repos/events'
import { ConflictError } from '../../../data/sync/version'
import { useAuth } from '../../../features/auth/AuthProvider'
import { Button } from '../../../ui/components/Button'
import { Loading } from '../../../ui/components/Loading'
import { Screen } from '../../../ui/components/Screen'
import { colors } from '../../../ui/tokens/colors'
import { hitSlop, radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { CalendarCell } from '../../../features/calendar/components/CalendarCell'
import { ChoiceChips } from '../../../features/calendar/components/ChoiceChips'
import { DayLedger } from '../../../features/calendar/components/DayLedger'
import { EventRow } from '../../../features/calendar/components/EventRow'
import { EventForm } from '../../../features/calendar/EventForm'
import { creatorFilterOptions, filterOccurrencesByCreator } from '../../../features/calendar/creatorFilter'
import type { CreatorFilter } from '../../../features/calendar/creatorFilter'
import { errorMessage } from '../../../features/calendar/errors'
import {
  formatDayHeading,
  formatEventCount,
  formatFullDate,
  formatMonthTitle,
  todayDateKey,
  weekdayHeaderLabels,
} from '../../../features/calendar/format'
import { activeWallets, displayCurrencyOf } from '../../../features/calendar/ledgerAggregate'
import { dayNetLabel } from '../../../features/calendar/ledgerFormat'
import type { DayNetLabel } from '../../../features/calendar/ledgerFormat'
import {
  buildMonthGrid,
  dateKeyParts,
  isSameMonth,
  shiftMonth,
  startOfMonthKey,
} from '../../../features/calendar/monthGrid'
import { QuickExpenseSheet } from '../../../features/calendar/QuickExpenseSheet'
import type { CalendarOccurrence, EventDraft } from '../../../features/calendar/types'
import { useEventAttachments } from '../../../features/calendar/attachments/useEventAttachments'
import { useMonthEvents } from '../../../features/calendar/useMonthEvents'
import { useMonthLedger } from '../../../features/calendar/useMonthLedger'
import { draftFromEvent, emptyDraft } from '../../../features/calendar/validation'
import { usePeopleNames } from '../../../ui/hooks/usePeopleNames'

/**
 * 日曆分頁（PROJECT.md §4.1「日曆與記事」、§4.2.8 兩人共享、§4.2.7 導覽；
 * M3.1／M3.2 加上「日曆顯示記帳」與「從日曆快速記帳」）。
 *
 * 畫面結構：
 * 1. 標題列；在日期上點兩下（或長按）→ 新增行程表單，日期已填入
 * 2. 月份切換列（上／下個月、今天）
 * 3. 週一開頭的 6×7 月視圖：今天外框、事件小圓點、當日淨額（支出 danger／收入 success）
 * 4. 點日期 → 下方依序顯示
 *    a. 當天事件（時間、標題、備註摘要）；點事件 → 編輯／刪除（EventForm）
 *    b. 「當日帳目」：唯讀清單（分類、備註、我的份額、共同／私人）
 * 5. 「＋ 記一筆」→ QuickExpenseSheet（日期固定為選取日，記進我的個人帳本）
 *
 * 記帳資料在 useMonthLedger：它會排除旅行帳本（§4.2.6 預設不計入），
 * 金額一律用 viewerShareMinor 算「我的份額」；畫面只顯示，不加總。
 *
 * 兩機同步（§6.2）：不做常駐連線，下拉重新整理即重新呼叫 repo。
 * 空狀態、載入中、讀取失敗與重新整理失敗都有可見提示，不靜默失敗。
 */

type CalendarFormState =
  | {
      readonly mode: 'create'
      /** React key：讓 create → update 的狀態變化不會重新掛載表單（相片暫存才不會消失） */
      readonly formKey: string
      readonly initialDraft: EventDraft
      /**
       * 第一次「儲存」建立事件後記在這裡；再次儲存改走 update，
       * 避免上傳失敗後重試時重複建立同一筆事件。
       */
      readonly createdEvent: CalendarEvent | null
    }
  | {
      readonly mode: 'edit'
      readonly formKey: string
      readonly event: CalendarEvent
      readonly occurrenceDate: string
      readonly initialDraft: EventDraft
    }

/** 月視圖固定週一開頭（PROJECT.md §4.1）。 */
const WEEK_STARTS_ON = 1

/** 年月選擇器用的月份標籤（索引 0 = 1 月）。 */
const MONTH_LABELS = [
  '1 月',
  '2 月',
  '3 月',
  '4 月',
  '5 月',
  '6 月',
  '7 月',
  '8 月',
  '9 月',
  '10 月',
  '11 月',
  '12 月',
] as const

/** 年月選擇器可直接點的年份（今年前後各 5 年）。若日後要更遠，用 ‹ › 逐年調整。 */
const CURRENT_YEAR = new Date().getFullYear()

/**
 * 年份晶片列的可見範圍（2026-12-03 修正）。
 *
 * 原本是寫死的「今年 −5 到 +10」，到 2036 之後就沒有晶片可按，看起來像壞掉。
 * 改成跟著「目前選取的年份」滑動，所以理論上沒有上限：
 * 用 ‹ › 走到 2045，清單就會長出 2042–2053。
 */
function buildYearOptions(selectedYear: number): number[] {
  const start = Math.min(selectedYear - 3, CURRENT_YEAR - 5)
  const end = Math.max(selectedYear + 8, CURRENT_YEAR + 10)
  const years: number[] = []
  for (let year = start; year <= end; year += 1) years.push(year)
  return years
}

/**
 * 樂觀鎖衝突（§6.2）要翻成看得懂的中文，而不是把底層英文訊息丟給使用者。
 */
function mutationErrorMessage(action: string, caught: unknown): string {
  if (caught instanceof ConflictError) {
    return `${action}失敗：這筆事件已被另一邊修改。請關閉表單、下拉重新整理後再操作一次。`
  }
  return `${action}失敗：${errorMessage(caught)}`
}

export default function CalendarScreen() {
  const [today] = useState<string>(() => todayDateKey())
  const { session } = useAuth()
  const viewerUserId = session?.user.id ?? null
  const people = usePeopleNames(viewerUserId)
  /** 顯示誰的行程：只影響畫面，資料仍是兩人共享（§4.1、2026-12-04）。 */
  const [creatorFilter, setCreatorFilter] = useState<CreatorFilter>('all')
  const [view, setView] = useState(() => {
    const parts = dateKeyParts(today)
    return { year: parts.year, monthIndex: parts.monthIndex }
  })
  const [selectedDate, setSelectedDate] = useState<string>(today)
  const [form, setForm] = useState<CalendarFormState | null>(null)
  /** 快速記帳的目標日期；null = 表單關閉（日期固定，不讓使用者改） */
  const [quickExpenseDate, setQuickExpenseDate] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [monthPickerOpen, setMonthPickerOpen] = useState(false)
  const [pickerYear, setPickerYear] = useState(view.year)
  const yearOptions = useMemo(() => buildYearOptions(pickerYear), [pickerYear])
  const yearScrollRef = useRef<ScrollViewInstance>(null)

  /** 每次開啟選擇器，把晶片列捲到目前選取的年份附近（否則打開時看不到它）。 */
  useEffect(() => {
    if (!monthPickerOpen) return
    const index = yearOptions.indexOf(pickerYear)
    if (index < 0) return
    const timer = setTimeout(() => {
      yearScrollRef.current?.scrollTo({ x: Math.max(0, index * 56 - 80), animated: false })
    }, 50)
    return () => clearTimeout(timer)
    // 只在開啟時定位；之後使用者自己點晶片不應該被拉回去。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthPickerOpen])
  /** 月份左右滑動時的位移（有阻力，放開會彈回 0） */
  const monthTranslateX = useRef(new Animated.Value(0)).current

  const {
    status,
    occurrencesByDate: allOccurrencesByDate,
    error,
    refreshing,
    reload,
  } = useMonthEvents(view.year, view.monthIndex, WEEK_STARTS_ON)

  /**
   * 依「全部／我／對方」篩選後的事件（§4.1、2026-12-04）。
   * 只影響畫面：資料沒有私人事件，也不會改動對方看到的內容（Q26）。
   */
  const occurrencesByDate = useMemo(
    () =>
      filterOccurrencesByCreator(
        allOccurrencesByDate,
        creatorFilter,
        viewerUserId,
        people.partnerUserId,
      ),
    [allOccurrencesByDate, creatorFilter, viewerUserId, people.partnerUserId],
  )

  /**
   * 當月帳目（M3.1）。與事件分開載入：日曆的行程不能因為記帳載入失敗而整頁掛掉，
   * 反之亦然；底部「當日帳目」區塊自行顯示載入／錯誤。
   */
  const monthLedger = useMonthLedger(view.year, view.monthIndex)

  /**
   * 回到日曆就重新載入（2026-12-03）。
   *
   * 為什麼需要：在「本地」改了一筆交易（金額／分類／刪除）再切回日曆，
   * 每日淨額與當日帳目都還是舊的。兩個資料源（事件、帳目）都要重載。
   *
   * 用 ref 保存 reload 函式：它們的 identity 會隨月份改變，
   * 直接放進依賴會讓這個 effect 反覆重跑（甚至來回觸發）。
   */
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const ledgerReloadRef = useRef(monthLedger.reload)
  ledgerReloadRef.current = monthLedger.reload
  const peopleReloadRef = useRef(people.reload)
  peopleReloadRef.current = people.reload
  const firstFocus = useRef(true)

  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false
        return
      }
      reloadRef.current('refresh')
      ledgerReloadRef.current()
      // 在設定頁改完名稱後回到日曆，晶片才會更新（2026-12-04）。
      peopleReloadRef.current()
    }, []),
  )
  /** 日曆金額顯示用的幣別（取第一個未歸檔錢包；沒有錢包時 HKD）。 */
  const ledgerCurrency = useMemo(
    () => displayCurrencyOf(monthLedger.wallets),
    [monthLedger.wallets],
  )
  /** 快速記帳的錢包選項：只有未歸檔（§7.3-6）。 */
  const selectableWallets = useMemo(
    () => activeWallets(monthLedger.wallets),
    [monthLedger.wallets],
  )
  /**
   * 日期 → 淨額標籤。淨額 = 收入 − 支出，已在 useMonthLedger 按我的份額算好；
   * 這裡只把「0／沒有交易」轉成 null（不顯示）並決定顏色。
   */
  const netLabelsByDate = useMemo(() => {
    const labels = new Map<string, DayNetLabel>()
    for (const [dateKey, day] of monthLedger.byDate) {
      const label = dayNetLabel(day.incomeMinor - day.expenseMinor, ledgerCurrency)
      if (label !== null) labels.set(dateKey, label)
    }
    return labels
  }, [monthLedger.byDate, ledgerCurrency])

  /**
   * 本月所有事件的 id（去重）。附件中介資料一次查完，避免每個事件各查一次（N+1）。
   * 這裡只取「有幾張相片」給 📷 數量用；簽名網址要等使用者打開表單才要（見 §6.12）。
   */
  const eventIds = useMemo(() => {
    const ids = new Set<string>()
    for (const occurrences of occurrencesByDate.values()) {
      for (const occurrence of occurrences) ids.add(occurrence.event.id)
    }
    return [...ids].sort()
  }, [occurrencesByDate])

  const { countByEvent, reload: reloadAttachments } = useEventAttachments(eventIds)

  const formSequence = useRef(0)

  const grid = useMemo(
    () => buildMonthGrid(view.year, view.monthIndex, WEEK_STARTS_ON),
    [view.year, view.monthIndex],
  )
  const weekdayLabels = useMemo(() => weekdayHeaderLabels(WEEK_STARTS_ON), [])
  const selectedOccurrences = occurrencesByDate.get(selectedDate) ?? []
  /** 選取日的帳目（可能 undefined = 這天沒有帳目）。 */
  const selectedDayLedger = monthLedger.byDate.get(selectedDate)

  const monthHasEvents = useMemo(() => {
    for (const [dateKey, occurrences] of occurrencesByDate) {
      if (occurrences.length > 0 && isSameMonth(dateKey, view.year, view.monthIndex)) {
        return true
      }
    }
    return false
  }, [occurrencesByDate, view.year, view.monthIndex])

  function goToMonth(delta: number) {
    const next = shiftMonth(view.year, view.monthIndex, delta)
    setView(next)

    const todayParts = dateKeyParts(today)
    setSelectedDate(
      todayParts.year === next.year && todayParts.monthIndex === next.monthIndex
        ? today
        : startOfMonthKey(next.year, next.monthIndex),
    )
  }

  function goToToday() {
    const parts = dateKeyParts(today)
    setView({ year: parts.year, monthIndex: parts.monthIndex })
    setSelectedDate(today)
  }

  /** 年月選擇器：開啟時以當前顯示月份為起點。 */
  function openMonthPicker() {
    setPickerYear(view.year)
    setMonthPickerOpen(true)
  }

  function handlePickMonth(monthIndex: number) {
    const next = { year: pickerYear, monthIndex }
    setView(next)
    const todayParts = dateKeyParts(today)
    setSelectedDate(
      todayParts.year === next.year && todayParts.monthIndex === next.monthIndex
        ? today
        : startOfMonthKey(next.year, next.monthIndex),
    )
    setMonthPickerOpen(false)
  }

  /** 換月就強制把滑動位移歸零（保險：避免任何殘留位移讓月曆看起來歪掉）。 */
  useEffect(() => {
    monthTranslateX.setValue(0)
  }, [view.year, view.monthIndex, monthTranslateX])

  /**
   * 在月曆格上左右滑動切換月份（2026-12-03 使用者要求）。
   *
   * 只在「水平位移明顯大於垂直」時才接管手勢，否則會搶走外層 ScrollView 的垂直捲動。
   * 拖動時給 0.35 的阻力（不會整頁跟著跑），放開後超過 70px 才換月，然後彈回原位。
   */
  const monthSwipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dx) > 14 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderMove: (_event, gesture) => {
          monthTranslateX.setValue(gesture.dx * 0.35)
        },
        onPanResponderRelease: (_event, gesture) => {
          const switching = Math.abs(gesture.dx) >= 70

          if (switching) {
            // 先歸零再換月。換月時月曆會在載入期間卸載，native-driven 的動畫會被丟掉，
            // 留下中間值就會出現「位置歪掉、要再滑一下才回正」（2026-12-03 實測回報）。
            monthTranslateX.setValue(0)
            goToMonth(gesture.dx <= -70 ? 1 : -1)
            return
          }

          Animated.timing(monthTranslateX, {
            toValue: 0,
            duration: 140,
            useNativeDriver: true,
          }).start()
        },
        onPanResponderTerminate: () => {
          Animated.timing(monthTranslateX, {
            toValue: 0,
            duration: 140,
            useNativeDriver: true,
          }).start()
        },
      }),
    [monthTranslateX, view.year, view.monthIndex],
  )

  function handleSelectDate(dateKey: string) {
    const parts = dateKeyParts(dateKey)
    if (parts.year !== view.year || parts.monthIndex !== view.monthIndex) {
      setView({ year: parts.year, monthIndex: parts.monthIndex })
    }
    setSelectedDate(dateKey)
  }

  function nextFormKey(prefix: string): string {
    formSequence.current += 1
    return `${prefix}-${formSequence.current}`
  }

  function openCreateForm(dateKey?: string) {
    const target = dateKey ?? selectedDate
    setFormError(null)
    setForm({
      mode: 'create',
      formKey: nextFormKey('create'),
      initialDraft: emptyDraft(target),
      createdEvent: null,
    })
  }

  /**
   * 點兩下或長按某一天 → 選取該日並直接開新增表單。
   * 使用者要求移除「新增」按鈕，改用這個手勢（2026-12-03）。
   */
  function handleCreateOn(dateKey: string) {
    handleSelectDate(dateKey)
    openCreateForm(dateKey)
  }

  function openEditForm(occurrence: CalendarOccurrence) {
    setFormError(null)
    setForm({
      mode: 'edit',
      formKey: nextFormKey(`event-${occurrence.event.id}`),
      event: occurrence.event,
      occurrenceDate: occurrence.occurrenceDate,
      initialDraft: draftFromEvent(occurrence.event),
    })
  }

  /** 關閉表單並重新整理月視圖與相片數量（上傳或刪除附件後都要更新 📷）。 */
  function closeForm() {
    setForm(null)
    setFormError(null)
    reload('refresh')
    reloadAttachments()
  }

  /**
   * 建立或更新事件（由表單呼叫）。
   *
   * 這裡刻意「只存事件、不關表單」：EventForm 要在事件建立後才逐張上傳相片，
   * 上傳失敗時表單要留著顯示「第 N 張失敗」並讓使用者重試。
   *
   * 冪等：新增模式第一次建立後記住 createdEvent；同一個表單再按儲存時改走 update，
   * 所以「事件建好了、相片失敗、使用者再按一次」不會多出一筆事件。
   * 回傳 null 表示失敗（錯誤已寫入 formError），EventForm 不再往下上傳。
   */
  async function handleSubmit(input: NewCalendarEvent): Promise<CalendarEvent | null> {
    if (form === null) return null
    const target = form

    setSubmitting(true)
    setFormError(null)

    try {
      if (target.mode === 'create') {
        if (target.createdEvent === null) {
          const created = await calendarEventRepo.create(input)
          setForm((previous) =>
            previous !== null && previous.formKey === target.formKey && previous.mode === 'create'
              ? { ...previous, createdEvent: created }
              : previous,
          )
          reload('refresh')
          return created
        }

        const updated = await calendarEventRepo.update(
          target.createdEvent.id,
          input,
          target.createdEvent.version,
        )
        setForm((previous) =>
          previous !== null && previous.formKey === target.formKey && previous.mode === 'create'
            ? { ...previous, createdEvent: updated }
            : previous,
        )
        reload('refresh')
        return updated
      }

      const updated = await calendarEventRepo.update(target.event.id, input, target.event.version)
      setForm((previous) =>
        previous !== null && previous.formKey === target.formKey && previous.mode === 'edit'
          ? { ...previous, event: updated, initialDraft: draftFromEvent(updated) }
          : previous,
      )
      reload('refresh')
      return updated
    } catch (caught) {
      setFormError(
        mutationErrorMessage(
          target.mode === 'create' && target.createdEvent === null ? '建立' : '儲存',
          caught,
        ),
      )
      return null
    } finally {
      setSubmitting(false)
    }
  }

  function confirmDeleteSeries() {
    if (form === null || form.mode !== 'edit') return

    const event = form.event
    Alert.alert(
      '刪除整個系列',
      `確定刪除「${event.title}」的所有發生日期？兩人的日曆都會移除。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void deleteSeries(event)
          },
        },
      ],
    )
  }

  async function deleteSeries(event: CalendarEvent): Promise<void> {
    setDeleting(true)
    setFormError(null)

    try {
      await calendarEventRepo.remove(event.id, event.version)
      closeForm()
    } catch (caught) {
      setFormError(mutationErrorMessage('刪除', caught))
    } finally {
      setDeleting(false)
    }
  }

  function confirmDeleteOccurrence() {
    if (form === null || form.mode !== 'edit') return

    const event = form.event
    const occurrenceDate = form.occurrenceDate
    Alert.alert(
      '只刪這一天',
      `只取消 ${formatDayHeading(occurrenceDate)} 這一次發生，其他日期不受影響。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void deleteOccurrence(event, occurrenceDate)
          },
        },
      ],
    )
  }

  async function deleteOccurrence(event: CalendarEvent, occurrenceDate: string): Promise<void> {
    setDeleting(true)
    setFormError(null)

    try {
      await calendarEventRepo.cancelOccurrence(event.id, occurrenceDate)
      closeForm()
    } catch (caught) {
      setFormError(mutationErrorMessage('刪除', caught))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Screen testID="calendar-screen">
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.title}>日曆</Text>
            <Text style={styles.subtitle}>點兩下日期即可新增；另一半的改動在下拉重新整理後出現。</Text>
          </View>
        </View>

        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上個月"
            hitSlop={hitSlop}
            onPress={() => goToMonth(-1)}
            style={styles.monthArrow}
          >
            <Text style={styles.monthArrowText}>‹</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`選擇年月，目前是 ${formatMonthTitle(view.year, view.monthIndex)}`}
            hitSlop={hitSlop}
            onPress={openMonthPicker}
            style={styles.monthTitleButton}
          >
            <Text style={styles.monthTitle}>{formatMonthTitle(view.year, view.monthIndex)}</Text>
            <Text style={styles.monthTitleChevron}>▾</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="下個月"
            hitSlop={hitSlop}
            onPress={() => goToMonth(1)}
            style={styles.monthArrow}
          >
            <Text style={styles.monthArrowText}>›</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="回到今天"
            onPress={goToToday}
            style={styles.todayButton}
          >
            <Text style={styles.todayLabel}>今天</Text>
          </Pressable>
        </View>

        <View style={styles.creatorBlock}>
          <ChoiceChips
            options={creatorFilterOptions(
              people.partnerKnown,
              people.viewerName,
              people.partnerName,
            )}
            value={creatorFilter}
            onChange={setCreatorFilter}
          />
          <Text style={styles.creatorHint}>
            只影響顯示；兩人的行程仍然共用同一個日曆，資料沒有私人／共享之分。
          </Text>
        </View>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        alwaysBounceVertical
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              reload('refresh')
              monthLedger.reload()
            }}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {status === 'loading' ? (
          <Loading label="讀取日曆中…" />
        ) : status === 'error' ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>讀取日曆失敗</Text>
            <Text style={styles.stateBody}>{error ?? '請稍後再試。'}</Text>
            <Button label="重新載入" onPress={() => reload('initial')} />
          </View>
        ) : (
          <>
            {error !== null ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{error}</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={hitSlop}
                  onPress={() => reload('refresh')}
                >
                  <Text style={styles.errorBannerAction}>重試</Text>
                </Pressable>
              </View>
            ) : null}

            <Animated.View
              style={{ transform: [{ translateX: monthTranslateX }] }}
              {...monthSwipe.panHandlers}
            >
              <View style={styles.weekdayRow}>
                {weekdayLabels.map((label) => (
                  <Text key={label} style={styles.weekdayLabel}>
                    {label}
                  </Text>
                ))}
              </View>

              <View>
                {grid.map((week, weekIndex) => (
                  <View key={`week-${weekIndex}`} style={styles.weekRow}>
                    {week.map((dateKey) => {
                      const occurrenceCount = occurrencesByDate.get(dateKey)?.length ?? 0
                      const net = netLabelsByDate.get(dateKey)
                      const netPart = net === undefined ? '' : `，淨額 ${net.text}`
                      return (
                        <CalendarCell
                          key={dateKey}
                          dateKey={dateKey}
                          inCurrentMonth={isSameMonth(dateKey, view.year, view.monthIndex)}
                          isToday={dateKey === today}
                          isSelected={dateKey === selectedDate}
                          occurrenceCount={occurrenceCount}
                          netLabel={net?.text ?? null}
                          netTone={net?.tone ?? null}
                          accessibilityLabel={`${formatFullDate(dateKey)}，${formatEventCount(
                            occurrenceCount,
                          )}${netPart}`}
                          onPress={handleSelectDate}
                          onDoubleTap={handleCreateOn}
                          onLongPress={handleCreateOn}
                        />
                      )
                    })}
                  </View>
                ))}
              </View>
            </Animated.View>

            <View style={styles.daySection}>
              <View style={styles.dayHeader}>
                <Text style={styles.dayTitle}>{formatDayHeading(selectedDate)}</Text>
                <Text style={styles.dayCount}>{formatEventCount(selectedOccurrences.length)}</Text>
              </View>

              {selectedOccurrences.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyTitle}>
                    {monthHasEvents ? '這天沒有行程' : '本月還沒有行程'}
                  </Text>
                  <Text style={styles.emptyBody}>
                    在日期上點兩下（或長按）即可新增行程；另一半的改動會在下拉重新整理後出現。
                  </Text>
                </View>
              ) : (
                <View style={styles.eventList}>
                  {selectedOccurrences.map((occurrence) => (
                    <EventRow
                      key={`${occurrence.event.id}@${occurrence.occurrenceDate}`}
                      occurrence={occurrence}
                      attachmentCount={countByEvent(occurrence.event.id)}
                      onPress={openEditForm}
                    />
                  ))}
                </View>
              )}
            </View>

            {/*
              當日帳目與上方事件列表分開（M3.1）：這邊只讀，快速記帳從「＋ 記一筆」進去，
              要修改或刪除請到「本地」分頁。
            */}
            <DayLedger
              status={monthLedger.status}
              error={monthLedger.error}
              summary={selectedDayLedger}
              categories={monthLedger.categories}
              onAdd={() => setQuickExpenseDate(selectedDate)}
              onRetry={monthLedger.reload}
            />
          </>
        )}
      </ScrollView>

      <Modal
        visible={monthPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMonthPickerOpen(false)}
      >
        <View style={styles.pickerRoot}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="關閉年月選擇"
            onPress={() => setMonthPickerOpen(false)}
          />
          <View style={styles.pickerCard}>
            <View style={styles.pickerYearRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="上一年"
                hitSlop={hitSlop}
                onPress={() => setPickerYear((current) => current - 1)}
                style={styles.monthArrow}
              >
                <Text style={styles.monthArrowText}>‹</Text>
              </Pressable>
              <Text style={styles.pickerYearText}>{pickerYear} 年</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="下一年"
                hitSlop={hitSlop}
                onPress={() => setPickerYear((current) => current + 1)}
                style={styles.monthArrow}
              >
                <Text style={styles.monthArrowText}>›</Text>
              </Pressable>
            </View>

            <ScrollView
              ref={yearScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.yearChips}
            >
              {yearOptions.map((year) => {
                const active = year === pickerYear
                return (
                  <Pressable
                    key={year}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setPickerYear(year)}
                    style={[styles.yearChip, active ? styles.yearChipActive : null]}
                  >
                    <Text style={[styles.yearChipText, active ? styles.yearChipTextActive : null]}>
                      {year}
                    </Text>
                  </Pressable>
                )
              })}
            </ScrollView>

            <View style={styles.pickerMonthGrid}>
              {MONTH_LABELS.map((label, index) => {
                const isCurrent = pickerYear === view.year && index === view.monthIndex
                return (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    onPress={() => handlePickMonth(index)}
                    style={[styles.pickerMonth, isCurrent ? styles.pickerMonthActive : null]}
                  >
                    <Text
                      style={[
                        styles.pickerMonthText,
                        isCurrent ? styles.pickerMonthTextActive : null,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => setMonthPickerOpen(false)}
              style={styles.pickerCancel}
            >
              <Text style={styles.pickerCancelText}>取消</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {form !== null ? (
        <EventForm
          key={form.formKey}
          mode={form.mode}
          eventId={form.mode === 'edit' ? form.event.id : null}
          initialDraft={form.initialDraft}
          submitting={submitting}
          serverError={formError}
          onCancel={() => {
            if (!submitting && !deleting) closeForm()
          }}
          onSubmit={handleSubmit}
          onSaved={closeForm}
          deleteActions={
            form.mode === 'edit'
              ? {
                  busy: deleting,
                  isRecurring: form.event.recurrence !== null,
                  occurrenceDate: form.occurrenceDate,
                  onDeleteSeries: confirmDeleteSeries,
                  onDeleteOccurrence: confirmDeleteOccurrence,
                }
              : undefined
          }
        />
      ) : null}

      {/*
        快速記帳：日期鎖定在選取的那一天；只在條件成立時掛載，
        所以每次開啟都是乾淨的表單（狀態不需要另外重置）。
      */}
      {quickExpenseDate === null ? null : (
        <QuickExpenseSheet
          visible
          dateKey={quickExpenseDate}
          wallets={selectableWallets}
          categories={monthLedger.categories}
          onCancel={() => setQuickExpenseDate(null)}
          onSubmit={async (input) => {
            await monthLedger.createExpense(input)
            setQuickExpenseDate(null)
          }}
        />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { gap: spacing.md, paddingTop: spacing.lg, paddingBottom: spacing.md },
  creatorBlock: { gap: spacing.xs },
  creatorHint: { ...text.caption },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  titleBlock: { flex: 1, gap: spacing.xs },
  title: { ...text.heading },
  subtitle: { ...text.caption },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  monthArrow: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
  },
  monthArrowText: { ...text.title, color: colors.primary },
  monthTitleButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  monthTitle: { ...text.title, textAlign: 'center' },
  monthTitleChevron: { ...text.caption, color: colors.textMuted },
  pickerRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  pickerCard: {
    width: '100%',
    maxWidth: 380,
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  pickerYearRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pickerYearText: { ...text.title, flex: 1, textAlign: 'center' },
  yearChips: { gap: spacing.sm, paddingVertical: spacing.xs },
  yearChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceMuted,
  },
  yearChipActive: { backgroundColor: colors.primary },
  yearChipText: { ...text.body },
  yearChipTextActive: { color: colors.textInverse, fontWeight: '700' },
  pickerMonthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  pickerMonth: {
    width: '25%',
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
  },
  pickerMonthActive: { backgroundColor: colors.primary },
  pickerMonthText: { ...text.body },
  pickerMonthTextActive: { color: colors.textInverse, fontWeight: '700' },
  pickerCancel: { alignItems: 'center', paddingVertical: spacing.sm },
  pickerCancelText: { ...text.body, color: colors.primary, fontWeight: '600' },
  todayButton: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  todayLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1, paddingBottom: spacing.xxl },
  stateBlock: {
    flex: 1,
    minHeight: 320,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xxxl,
  },
  stateTitle: { ...text.title },
  stateBody: { ...text.caption, textAlign: 'center' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorBannerText: { ...text.caption, color: colors.danger, flex: 1 },
  errorBannerAction: { ...text.caption, color: colors.danger, fontWeight: '700' },
  weekdayRow: { flexDirection: 'row', paddingBottom: spacing.xs },
  weekdayLabel: {
    ...text.caption,
    flex: 1,
    textAlign: 'center',
    fontWeight: '600',
  },
  weekRow: { flexDirection: 'row' },
  daySection: { marginTop: spacing.xl, gap: spacing.md },
  dayHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  dayTitle: { ...text.title },
  dayCount: { ...text.caption },
  emptyCard: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  emptyTitle: { ...text.bodyLarge, fontWeight: '600' },
  emptyBody: { ...text.caption, textAlign: 'center' },
  eventList: { gap: spacing.sm },
})
