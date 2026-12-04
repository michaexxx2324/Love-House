import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'

import type {
  Countdown,
  IntimacyLog,
  NewCountdown,
  NewIntimacyLog,
  NewPeriodLog,
  NewTodo,
  PeriodLog,
  Todo,
} from '../../../data/repos/types'
import { useAuth } from '../../../features/auth/AuthProvider'
import { CountdownForm } from '../../../features/life/components/CountdownForm'
import { CountdownRow } from '../../../features/life/components/CountdownRow'
import { IntimacyForm } from '../../../features/life/components/IntimacyForm'
import { IntimacyLogRow } from '../../../features/life/components/IntimacyLogRow'
import { PeriodForm } from '../../../features/life/components/PeriodForm'
import { PeriodLogRow } from '../../../features/life/components/PeriodLogRow'
import { PeriodSummaryCard } from '../../../features/life/components/PeriodSummaryCard'
import { TodoForm } from '../../../features/life/components/TodoForm'
import { TodoRow } from '../../../features/life/components/TodoRow'
import { groupCountdowns } from '../../../features/life/countdownMath'
import { emptyCountdownDraft } from '../../../features/life/countdownValidation'
import type { CountdownDraft } from '../../../features/life/countdownValidation'
import { summarisePeriod } from '../../../features/life/periodMath'
import { emptyIntimacyDraft, emptyPeriodDraft } from '../../../features/life/privateLogValidation'
import type { IntimacyDraft, PeriodDraft } from '../../../features/life/privateLogValidation'
import { countOpen, groupTodos, todayDateKey } from '../../../features/life/todoGrouping'
import { useCountdowns } from '../../../features/life/useCountdowns'
import { usePrivateLogs } from '../../../features/life/usePrivateLogs'
import { useTodos } from '../../../features/life/useTodos'
import { emptyTodoDraft } from '../../../features/life/validation'
import type { TodoDraft } from '../../../features/life/validation'
import { Button } from '../../../ui/components/Button'
import { Loading } from '../../../ui/components/Loading'
import { Screen } from '../../../ui/components/Screen'
import { usePeopleNames } from '../../../ui/hooks/usePeopleNames'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 生活分頁 — M4.1 待辦 ＋ M4.2 倒數（PROJECT.md §4.3、§4.2.8）。
 *
 * 設計取捨
 * - 生活是**兩人共享**（Q26）：兩個模組都不區分「我的／她的」，兩人都看到全部。
 *   待辦的「指派」只是標記誰負責（顯示「我／對方」小標籤），不是可見性開關。
 * - 待辦分組（逾期／今日／本週／之後／未定日期）交給 todoGrouping.ts；
 *   倒數的「下一次、還有幾天」（含每年重複與 2月29日）交給 countdownMath.ts。
 *   兩者都是純函式、有單元測試，畫面只負責排版。
 * - 兩個模組各自載入、各自失敗：待辦讀不到不該讓倒數也空白，反之亦然。
 * - 同步沿用 M1–M3：進頁面載入一次、回到分頁與下拉重新整理（§6.12）。
 * - 經期、親密記錄不在這版（M4.3）；footer 誠實寫出來。
 */

type TodoModalState =
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly todo: Todo }
  | null

type CountdownModalState =
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly countdown: Countdown }
  | null

type PeriodModalState =
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly log: PeriodLog }
  | null

type IntimacyModalState =
  | { readonly kind: 'create' }
  | { readonly kind: 'edit'; readonly log: IntimacyLog }
  | null

export default function LifeScreen() {
  const { session } = useAuth()
  const viewerUserId = session?.user.id ?? null

  const todos = useTodos(viewerUserId)
  const countdowns = useCountdowns()
  const privateLogs = usePrivateLogs()
  const people = usePeopleNames(viewerUserId)

  /** 「今天」只在進頁面時取一次；跨午夜就靠下一次 focus 更新。 */
  const [todayKey, setTodayKey] = useState<string>(() => todayDateKey())
  const [todoModal, setTodoModal] = useState<TodoModalState>(null)
  const [countdownModal, setCountdownModal] = useState<CountdownModalState>(null)
  const [periodModal, setPeriodModal] = useState<PeriodModalState>(null)
  const [intimacyModal, setIntimacyModal] = useState<IntimacyModalState>(null)
  /** 正在寫入的待辦 id（勾選）：暫停該列互動，避免連點造成版本衝突。 */
  const [busyTodoId, setBusyTodoId] = useState<string | null>(null)
  const [todoFormBusy, setTodoFormBusy] = useState(false)
  const [countdownFormBusy, setCountdownFormBusy] = useState(false)
  const [periodFormBusy, setPeriodFormBusy] = useState(false)
  const [intimacyFormBusy, setIntimacyFormBusy] = useState(false)
  const [showDone, setShowDone] = useState(false)

  const todoGroups = useMemo(() => groupTodos(todos.todos, todayKey), [todos.todos, todayKey])
  const openCount = useMemo(() => countOpen(todos.todos), [todos.todos])
  const countdownGroups = useMemo(
    () => groupCountdowns(countdowns.countdowns, todayKey),
    [countdowns.countdowns, todayKey],
  )
  const periodSummary = useMemo(
    () =>
      summarisePeriod(
        privateLogs.periods.map((log) => log.startedOn),
        todayKey,
      ),
    [privateLogs.periods, todayKey],
  )

  /**
   * 回到這個分頁就重新整理（與 local.tsx 相同做法，2026-12-03）。
   * 另一半可能在另一部機新增或勾選；進來時拿到最新版本。
   * 第一次 focus 不重載（掛載時已經載過）。
   */
  const reloadTodosRef = useRef(todos.reload)
  reloadTodosRef.current = todos.reload
  const reloadCountdownsRef = useRef(countdowns.reload)
  reloadCountdownsRef.current = countdowns.reload
  const reloadPrivateRef = useRef(privateLogs.reload)
  reloadPrivateRef.current = privateLogs.reload
  const peopleReloadRef = useRef(people.reload)
  peopleReloadRef.current = people.reload
  const firstFocus = useRef(true)
  useFocusEffect(
    useCallback(() => {
      setTodayKey(todayDateKey())
      if (firstFocus.current) {
        firstFocus.current = false
        return
      }
      reloadTodosRef.current('refresh')
      reloadCountdownsRef.current('refresh')
      reloadPrivateRef.current('refresh')
      // 在設定頁改完名稱後回到生活頁，指派標籤才會更新（2026-12-04）。
      peopleReloadRef.current()
    }, []),
  )

  function refreshAll(): void {
    todos.reload('refresh')
    countdowns.reload('refresh')
    privateLogs.reload('refresh')
  }

  function openCreateTodo(): void {
    todos.dismissActionError()
    setTodoModal({ kind: 'create' })
  }

  function openEditTodo(todo: Todo): void {
    todos.dismissActionError()
    setTodoModal({ kind: 'edit', todo })
  }

  function openCreateCountdown(): void {
    countdowns.dismissActionError()
    setCountdownModal({ kind: 'create' })
  }

  function openEditCountdown(countdown: Countdown): void {
    countdowns.dismissActionError()
    setCountdownModal({ kind: 'edit', countdown })
  }

  function todoDraftOf(target: Todo | null): TodoDraft {
    if (target === null) return emptyTodoDraft(viewerUserId)
    return {
      title: target.title,
      notes: target.notes ?? '',
      assigneeUserId: target.assigneeUserId,
      dueOn: target.dueOn,
    }
  }

  function countdownDraftOf(target: Countdown | null): CountdownDraft {
    if (target === null) return emptyCountdownDraft()
    return {
      title: target.title,
      notes: target.notes ?? '',
      targetOn: target.targetOn,
      repeatsYearly: target.repeatsYearly,
    }
  }

  function openCreatePeriod(): void {
    privateLogs.dismissActionError()
    setPeriodModal({ kind: 'create' })
  }

  function openEditPeriod(log: PeriodLog): void {
    privateLogs.dismissActionError()
    setPeriodModal({ kind: 'edit', log })
  }

  function openCreateIntimacy(): void {
    privateLogs.dismissActionError()
    setIntimacyModal({ kind: 'create' })
  }

  function openEditIntimacy(log: IntimacyLog): void {
    privateLogs.dismissActionError()
    setIntimacyModal({ kind: 'edit', log })
  }

  function periodDraftOf(target: PeriodLog | null): PeriodDraft {
    if (target === null) return emptyPeriodDraft(todayKey)
    return { startedOn: target.startedOn, note: target.note ?? '' }
  }

  function intimacyDraftOf(target: IntimacyLog | null): IntimacyDraft {
    if (target === null) return emptyIntimacyDraft(todayKey)
    return {
      occurredOn: target.occurredOn,
      mood: target.mood,
      note: target.note ?? '',
    }
  }

  async function handleToggleTodo(todo: Todo): Promise<void> {
    if (busyTodoId !== null) return
    setBusyTodoId(todo.id)
    try {
      await todos.setTodoDone(todo.id, todo.doneAt === null, todo.version)
    } finally {
      setBusyTodoId(null)
    }
  }

  async function handleTodoSubmit(input: NewTodo): Promise<void> {
    if (todoModal === null || todoFormBusy) return

    setTodoFormBusy(true)
    try {
      const ok =
        todoModal.kind === 'create'
          ? await todos.createTodo(input)
          : await todos.updateTodo(todoModal.todo.id, input, todoModal.todo.version)
      if (ok) setTodoModal(null)
    } finally {
      setTodoFormBusy(false)
    }
  }

  async function handleCountdownSubmit(input: NewCountdown): Promise<void> {
    if (countdownModal === null || countdownFormBusy) return

    setCountdownFormBusy(true)
    try {
      const ok =
        countdownModal.kind === 'create'
          ? await countdowns.createCountdown(input)
          : await countdowns.updateCountdown(
              countdownModal.countdown.id,
              input,
              countdownModal.countdown.version,
            )
      if (ok) setCountdownModal(null)
    } finally {
      setCountdownFormBusy(false)
    }
  }

  function confirmDeleteTodo(todo: Todo): void {
    Alert.alert(
      '刪除待辦',
      `「${todo.title}」會從兩人的清單消失。資料會標記為已刪除，不會立即永久清除。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const ok = await todos.removeTodo(todo.id, todo.version)
              if (ok) setTodoModal(null)
            })()
          },
        },
      ],
    )
  }

  function confirmDeleteCountdown(target: Countdown): void {
    Alert.alert(
      '刪除倒數',
      `「${target.title}」會從兩人的清單消失。資料會標記為已刪除，不會立即永久清除。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const ok = await countdowns.removeCountdown(target.id, target.version)
              if (ok) setCountdownModal(null)
            })()
          },
        },
      ],
    )
  }

  async function handlePeriodSubmit(input: NewPeriodLog): Promise<void> {
    if (periodModal === null || periodFormBusy) return

    setPeriodFormBusy(true)
    try {
      const ok =
        periodModal.kind === 'create'
          ? await privateLogs.createPeriod(input)
          : await privateLogs.updatePeriod(periodModal.log.id, input, periodModal.log.version)
      if (ok) setPeriodModal(null)
    } finally {
      setPeriodFormBusy(false)
    }
  }

  async function handleIntimacySubmit(input: NewIntimacyLog): Promise<void> {
    if (intimacyModal === null || intimacyFormBusy) return

    setIntimacyFormBusy(true)
    try {
      const ok =
        intimacyModal.kind === 'create'
          ? await privateLogs.createIntimacy(input)
          : await privateLogs.updateIntimacy(
              intimacyModal.log.id,
              input,
              intimacyModal.log.version,
            )
      if (ok) setIntimacyModal(null)
    } finally {
      setIntimacyFormBusy(false)
    }
  }

  function confirmDeletePeriod(log: PeriodLog): void {
    Alert.alert('刪除經期記錄', '這筆記錄會從兩人的清單消失（資料標記為已刪除）。', [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const ok = await privateLogs.removePeriod(log.id, log.version)
            if (ok) setPeriodModal(null)
          })()
        },
      },
    ])
  }

  function confirmDeleteIntimacy(log: IntimacyLog): void {
    Alert.alert('刪除記錄', '這筆記錄會從兩人的清單消失（資料標記為已刪除）。', [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const ok = await privateLogs.removeIntimacy(log.id, log.version)
            if (ok) setIntimacyModal(null)
          })()
        },
      },
    ])
  }

  return (
    <Screen testID="life-screen">
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>生活</Text>
          <Text style={styles.subtitle}>
            兩人共享的待辦、倒數、經期與親密記錄。待辦的「指派」只是標記誰負責，兩人都看得到全部。
          </Text>
        </View>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={
              todos.refreshing || countdowns.refreshing || privateLogs.refreshing
            }
            onRefresh={refreshAll}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {todos.error === null ? null : (
          <Banner
            message={todos.error}
            actionLabel="重試"
            onPress={() => todos.reload('refresh')}
          />
        )}
        {todos.actionError === null ? null : (
          <Banner
            message={todos.actionError}
            actionLabel="重新整理"
            onPress={() => {
              todos.dismissActionError()
              todos.reload('refresh')
            }}
          />
        )}

        {/* ---------------------------- 待辦 ---------------------------- */}
        <View style={styles.sectionBlock}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <Text style={styles.moduleTitle}>待辦</Text>
              <Text style={styles.moduleCount}>
                {todos.status === 'ready'
                  ? openCount === 0
                    ? '全部完成'
                    : `未完成 ${openCount} 項`
                  : ''}
              </Text>
            </View>
            <AddChip label="新增待辦" onPress={openCreateTodo} testID="open-todo-form" />
          </View>

          {todos.status === 'loading' ? (
            <Loading label="讀取待辦中…" />
          ) : todos.status === 'error' ? (
            <View style={styles.stateBlock}>
              <Text style={styles.stateTitle}>無法載入待辦</Text>
              <Text style={styles.stateBody}>{todos.error ?? '請稍後再試。'}</Text>
              <Button label="重新載入" onPress={() => todos.reload('initial')} />
            </View>
          ) : todos.todos.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>還沒有待辦</Text>
              <Text style={styles.emptyBody}>
                新增第一件事，兩人的手機都會看到；到期日可以不填。
              </Text>
              <Button label="新增待辦" variant="secondary" onPress={openCreateTodo} />
            </View>
          ) : (
            todoGroups.map((group) => {
              if (group.bucket === 'done' && !showDone) {
                return (
                  <Pressable
                    key={group.bucket}
                    accessibilityRole="button"
                    accessibilityLabel={`展開已完成 ${group.todos.length} 項`}
                    onPress={() => setShowDone(true)}
                    style={styles.doneHeader}
                  >
                    <Text style={styles.groupTitle}>已完成</Text>
                    <Text style={styles.doneToggle}>{group.todos.length} 項 · 展開</Text>
                  </Pressable>
                )
              }

              return (
                <View key={group.bucket} style={styles.groupBlock}>
                  <View style={styles.groupHeader}>
                    <Text
                      style={[
                        styles.groupTitle,
                        group.bucket === 'overdue' ? styles.groupTitleOverdue : null,
                      ]}
                    >
                      {group.title}
                    </Text>
                    {group.bucket === 'overdue' ? (
                      <Text style={styles.groupHint}>已過到期日</Text>
                    ) : null}
                    {group.bucket === 'done' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="收起已完成"
                        onPress={() => setShowDone(false)}
                        style={styles.collapseButton}
                      >
                        <Text style={styles.doneToggle}>收起</Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.groupCount}>{group.todos.length}</Text>
                    )}
                  </View>

                  <View style={styles.card}>
                    {group.todos.map((todo, index) => (
                      <View key={todo.id} style={index === 0 ? undefined : styles.rowDivider}>
                        <TodoRow
                          todo={todo}
                          todayKey={todayKey}
                          viewerUserId={viewerUserId}
                          partnerUserId={todos.partnerUserId}
                          viewerLabel={people.viewerName}
                          partnerLabel={people.partnerName}
                          disabled={busyTodoId !== null || todoFormBusy}
                          onToggle={(target) => {
                            void handleToggleTodo(target)
                          }}
                          onPress={openEditTodo}
                        />
                      </View>
                    ))}
                  </View>
                </View>
              )
            })
          )}
        </View>

        {/* ---------------------------- 倒數 ---------------------------- */}
        <View style={styles.sectionBlock}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <Text style={styles.moduleTitle}>倒數</Text>
              <Text style={styles.moduleCount}>
                {countdowns.status === 'ready' ? `${countdowns.countdowns.length} 項` : ''}
              </Text>
            </View>
            <AddChip
              label="新增倒數"
              onPress={openCreateCountdown}
              testID="open-countdown-form"
            />
          </View>

          {countdowns.error === null ? null : (
            <Banner
              message={countdowns.error}
              actionLabel="重試"
              onPress={() => countdowns.reload('refresh')}
            />
          )}
          {countdowns.actionError === null ? null : (
            <Banner
              message={countdowns.actionError}
              actionLabel="重新整理"
              onPress={() => {
                countdowns.dismissActionError()
                countdowns.reload('refresh')
              }}
            />
          )}

          {countdowns.status === 'loading' ? (
            <Loading label="讀取倒數中…" />
          ) : countdowns.status === 'error' ? (
            <View style={styles.stateBlock}>
              <Text style={styles.stateTitle}>無法載入倒數</Text>
              <Text style={styles.stateBody}>{countdowns.error ?? '請稍後再試。'}</Text>
              <Button label="重新載入" onPress={() => countdowns.reload('initial')} />
            </View>
          ) : countdownGroups.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>還沒有倒數</Text>
              <Text style={styles.emptyBody}>
                生日、交往紀念日、旅行都可以倒數；開啟「每年重複」就會每年自動計算。
              </Text>
              <Button label="新增倒數" variant="secondary" onPress={openCreateCountdown} />
            </View>
          ) : (
            countdownGroups.map((group) => (
              <View key={group.group} style={styles.groupBlock}>
                <View style={styles.groupHeader}>
                  <Text style={styles.groupTitle}>{group.title}</Text>
                  <Text style={styles.groupCount}>{group.items.length}</Text>
                </View>

                <View style={styles.card}>
                  {group.items.map((item, index) => (
                    <View
                      key={item.countdown.id}
                      style={index === 0 ? undefined : styles.rowDivider}
                    >
                      <CountdownRow
                        countdown={item.countdown}
                        timing={item.timing}
                        todayKey={todayKey}
                        disabled={countdownFormBusy}
                        onPress={openEditCountdown}
                      />
                    </View>
                  ))}
                </View>
              </View>
            ))
          )}
        </View>

        {/* ---------------------------- 經期 ---------------------------- */}
        <View style={styles.sectionBlock}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <Text style={styles.moduleTitle}>經期</Text>
              <Text style={styles.moduleCount}>
                {privateLogs.status === 'ready'
                  ? `${privateLogs.periods.length} 次記錄`
                  : ''}
              </Text>
            </View>
            <AddChip label="記錄經期" onPress={openCreatePeriod} testID="open-period-form" />
          </View>

          {privateLogs.error === null ? null : (
            <Banner
              message={privateLogs.error}
              actionLabel="重試"
              onPress={() => privateLogs.reload('refresh')}
            />
          )}
          {privateLogs.actionError === null ? null : (
            <Banner
              message={privateLogs.actionError}
              actionLabel="重新整理"
              onPress={() => {
                privateLogs.dismissActionError()
                privateLogs.reload('refresh')
              }}
            />
          )}

          {privateLogs.status === 'loading' ? (
            <Loading label="讀取記錄中…" />
          ) : privateLogs.status === 'error' ? (
            <View style={styles.stateBlock}>
              <Text style={styles.stateTitle}>無法載入記錄</Text>
              <Text style={styles.stateBody}>{privateLogs.error ?? '請稍後再試。'}</Text>
              <Button label="重新載入" onPress={() => privateLogs.reload('initial')} />
            </View>
          ) : (
            <>
              {periodSummary === null ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>還沒有經期記錄</Text>
                  <Text style={styles.emptyBody}>
                    記錄開始日就會估算下次與易孕期；只是估算，不是醫療建議。
                  </Text>
                  <Button label="記錄經期" variant="secondary" onPress={openCreatePeriod} />
                </View>
              ) : (
                <PeriodSummaryCard summary={periodSummary} />
              )}

              {privateLogs.periods.length === 0 ? null : (
                <View style={styles.card}>
                  {privateLogs.periods.map((log, index) => (
                    <View key={log.id} style={index === 0 ? undefined : styles.rowDivider}>
                      <PeriodLogRow
                        log={log}
                        disabled={periodFormBusy}
                        onPress={openEditPeriod}
                      />
                    </View>
                  ))}
                </View>
              )}
            </>
          )}
        </View>

        {/* ---------------------------- 親密 ---------------------------- */}
        <View style={styles.sectionBlock}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <Text style={styles.moduleTitle}>親密</Text>
              <Text style={styles.moduleCount}>
                {privateLogs.status === 'ready' ? `${privateLogs.intimacy.length} 筆` : ''}
              </Text>
            </View>
            <AddChip
              label="新增記錄"
              onPress={openCreateIntimacy}
              testID="open-intimacy-form"
            />
          </View>

          <Text style={styles.privacyNote}>只有你們兩人看得到；不進任何統計。</Text>

          {privateLogs.status !== 'ready' ? null : privateLogs.intimacy.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>還沒有記錄</Text>
              <Text style={styles.emptyBody}>日期、心情（可留空）與備註。</Text>
              <Button label="新增記錄" variant="secondary" onPress={openCreateIntimacy} />
            </View>
          ) : (
            <View style={styles.card}>
              {privateLogs.intimacy.map((log, index) => (
                <View key={log.id} style={index === 0 ? undefined : styles.rowDivider}>
                  <IntimacyLogRow
                    log={log}
                    disabled={intimacyFormBusy}
                    onPress={openEditIntimacy}
                  />
                </View>
              ))}
            </View>
          )}
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerTitle}>
            已完成：待辦（M4.1）、倒數（M4.2）、經期與親密（M4.3）
          </Text>
          <Text style={styles.footerBody}>
            M4 生活模組完成。下一步是 APK（M6）；待辦到期、倒數與經期的本地提醒都還沒做。
          </Text>
        </View>
      </ScrollView>

      {todoModal === null ? null : (
        <TodoForm
          key={todoModal.kind === 'edit' ? todoModal.todo.id : 'create'}
          mode={todoModal.kind === 'edit' ? 'edit' : 'create'}
          initial={todoDraftOf(todoModal.kind === 'edit' ? todoModal.todo : null)}
          memberIds={todos.memberIds}
          viewerUserId={viewerUserId}
          partnerUserId={todos.partnerUserId}
          viewerLabel={people.viewerName}
          partnerLabel={people.partnerName}
          busy={todoFormBusy}
          onClose={() => {
            if (todoFormBusy) return
            setTodoModal(null)
          }}
          onSubmit={(input) => {
            void handleTodoSubmit(input)
          }}
          onDelete={
            todoModal.kind === 'edit' ? () => confirmDeleteTodo(todoModal.todo) : undefined
          }
        />
      )}

      {countdownModal === null ? null : (
        <CountdownForm
          key={countdownModal.kind === 'edit' ? countdownModal.countdown.id : 'create'}
          mode={countdownModal.kind === 'edit' ? 'edit' : 'create'}
          initial={countdownDraftOf(
            countdownModal.kind === 'edit' ? countdownModal.countdown : null,
          )}
          busy={countdownFormBusy}
          onClose={() => {
            if (countdownFormBusy) return
            setCountdownModal(null)
          }}
          onSubmit={(input) => {
            void handleCountdownSubmit(input)
          }}
          onDelete={
            countdownModal.kind === 'edit'
              ? () => confirmDeleteCountdown(countdownModal.countdown)
              : undefined
          }
        />
      )}

      {periodModal === null ? null : (
        <PeriodForm
          key={periodModal.kind === 'edit' ? periodModal.log.id : 'create'}
          mode={periodModal.kind === 'edit' ? 'edit' : 'create'}
          initial={periodDraftOf(periodModal.kind === 'edit' ? periodModal.log : null)}
          todayKey={todayKey}
          busy={periodFormBusy}
          onClose={() => {
            if (periodFormBusy) return
            setPeriodModal(null)
          }}
          onSubmit={(input) => {
            void handlePeriodSubmit(input)
          }}
          onDelete={
            periodModal.kind === 'edit' ? () => confirmDeletePeriod(periodModal.log) : undefined
          }
        />
      )}

      {intimacyModal === null ? null : (
        <IntimacyForm
          key={intimacyModal.kind === 'edit' ? intimacyModal.log.id : 'create'}
          mode={intimacyModal.kind === 'edit' ? 'edit' : 'create'}
          initial={intimacyDraftOf(intimacyModal.kind === 'edit' ? intimacyModal.log : null)}
          todayKey={todayKey}
          busy={intimacyFormBusy}
          onClose={() => {
            if (intimacyFormBusy) return
            setIntimacyModal(null)
          }}
          onSubmit={(input) => {
            void handleIntimacySubmit(input)
          }}
          onDelete={
            intimacyModal.kind === 'edit'
              ? () => confirmDeleteIntimacy(intimacyModal.log)
              : undefined
          }
        />
      )}
    </Screen>
  )
}

interface BannerProps {
  readonly message: string
  readonly actionLabel: string
  readonly onPress: () => void
}

function Banner({ message, actionLabel, onPress }: BannerProps) {
  return (
    <View style={styles.banner}>
      <Text style={styles.bannerText}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={actionLabel}
        onPress={onPress}
        style={styles.bannerAction}
      >
        <Text style={styles.bannerActionLabel}>{actionLabel}</Text>
      </Pressable>
    </View>
  )
}

interface AddChipProps {
  readonly label: string
  readonly onPress: () => void
  readonly testID: string
}

function AddChip({ label, onPress, testID }: AddChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.addChip}
      testID={testID}
    >
      <Text style={styles.addChipLabel}>＋ {label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingTop: spacing.xxl,
    paddingBottom: spacing.lg,
  },
  titleBlock: { gap: spacing.xs },
  title: { ...text.heading },
  subtitle: { ...text.body, color: colors.textMuted },
  body: { flex: 1 },
  bodyContent: { gap: spacing.xl, paddingBottom: spacing.xxl },
  stateBlock: {
    gap: spacing.md,
    padding: spacing.xl,
    alignItems: 'center',
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceMuted,
  },
  stateTitle: { ...text.title },
  stateBody: { ...text.body, color: colors.textMuted, textAlign: 'center' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  bannerText: { ...text.caption, color: colors.danger, flex: 1 },
  bannerAction: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  bannerActionLabel: { ...text.caption, color: colors.danger, fontWeight: '700' },
  sectionBlock: { gap: spacing.md },
  moduleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingBottom: spacing.xs,
  },
  moduleTitleRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  moduleTitle: { ...text.heading, fontSize: 22, lineHeight: 30 },
  moduleCount: { ...text.caption },
  addChip: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  addChipLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  emptyState: {
    gap: spacing.sm,
    alignItems: 'center',
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  emptyTitle: { ...text.bodyLarge, fontWeight: '600' },
  emptyBody: { ...text.caption, textAlign: 'center' },
  groupBlock: { gap: spacing.xs },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  groupTitle: { ...text.body, fontWeight: '700' },
  groupTitleOverdue: { color: colors.danger },
  groupHint: { ...text.caption, color: colors.danger },
  groupCount: { ...text.caption },
  doneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    minHeight: 40,
  },
  doneToggle: { ...text.caption, color: colors.primary, fontWeight: '600' },
  collapseButton: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
  },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  footer: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
  },
  footerTitle: { ...text.caption, fontWeight: '700' },
  footerBody: { ...text.caption },
  privacyNote: { ...text.caption },
})
