import { useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import type { Goal, GoalVisibility, Wallet } from '../../../data/repos/types'
import { goalRepo } from '../../../data/repos/goals'
import { currencyOptions } from '../../../lib/currency'
import { Button } from '../../../ui/components/Button'
import { DateTimeField } from '../../../ui/components/DateTimeField'
import { TextField } from '../../../ui/components/TextField'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'
import { ChoiceChips } from './components/ChoiceChips'
import { EmptyState } from './components/EmptyState'
import { GoalProgress } from './components/ProgressBar'
import { SectionCard } from './components/SectionCard'
import { SelectField } from './components/SelectField'
import { mutationErrorMessage } from './errors'
import { formatDayHeading, formatMoney, goalProgressRatio } from './format'
import {
  GOAL_VISIBILITY_HINT,
  GOAL_VISIBILITY_OPTIONS,
  goalVisibilityLabel,
  isCoupleGoal,
} from './goalFormat'
import { GoalDepositSheet } from './GoalDepositSheet'
import { GoalHistory } from './GoalHistory'
import { walletMap } from './select'
import type { GoalFormDraft, GoalFormErrors, GoalFormField } from './types'
import { useGoalWallets } from './useGoalWallets'
import { useViewerUserId } from './useViewerUserId'
import { validateGoalDraft } from './validation'

/**
 * 存錢目標（PROJECT.md §4.2.2「存錢目標：目標金額、期限、進度」、§7.2 Goal）。
 *
 * 2026-12-03 改版：
 * 1. 新增目標可選「私人／共同」存款（GoalDraft.visibility）：
 *    私人＝只有我看到；共同＝兩人都看到、也可以一起存。
 * 2. 「存入／提出」改成真的從錢包扣錢（方案 A）：開 SheetModal 選金額、錢包、
 *    日期與備註，呼叫 `goalRepo.deposit(goalId, draft)`。舊的 addSaved 路徑不再使用，
 *    避免出現「目標進度變了、錢包餘額沒動」的兩套邏輯。
 * 3. 目標卡可展開存款歷史（`goalRepo.listDeposits(goalId)`）：
 *    日期、金額（正綠負紅＋ +/- 號）、錢包、備註、建立者（自己／對方）。
 *
 * 進度＝`savedMinor / targetMinor`（比例由 format.goalProgressRatio 的純函式算）。
 * 金額一律經 formatMoney（內部走 lib/money.formatMinor），不自己除 100（§7.3-4）。
 *
 * 資料載入的假設：
 * - local.tsx 目前只傳 goals，沒有 wallets／viewerUserId；因此錢包清單與目前登入者
 *   由元件自行補齊（GoalList 的選填 props 讓畫面日後可以直接傳入，避免重複查詢）。
 * - 存款成功後呼叫 `onChanged()` 讓畫面重新載入（savedMinor 與錢包餘額都會變），
 *   同時遞增 historyVersion 讓已展開的歷史重新查詢。
 */

interface GoalListProps {
  readonly ledgerId: string
  readonly goals: readonly Goal[]
  readonly defaultCurrency: string
  /** 新增或存入／提出成功後請畫面重新載入 */
  readonly onChanged: () => void
  /** 選填：目前帳本的錢包（含已歸檔）。未傳時元件自行載入。 */
  readonly wallets?: readonly Wallet[]
  /** 選填：目前登入者 id；未傳時元件自行向 auth 讀取。 */
  readonly viewerUserId?: string | null
  /** 選填：顯示名稱（自訂名稱或「自己／對方」）。 */
  readonly viewerLabel?: string
  readonly partnerLabel?: string
}

export function GoalList({
  ledgerId,
  goals,
  defaultCurrency,
  onChanged,
  wallets,
  viewerUserId,
  viewerLabel = '自己',
  partnerLabel = '對方',
}: GoalListProps) {
  const [formOpen, setFormOpen] = useState(false)
  const [draft, setDraft] = useState<GoalFormDraft>(() => ({
    name: '',
    target: '',
    currency: defaultCurrency,
    targetDate: '',
  }))
  /** 可見性獨立於 GoalFormDraft（型別由資料層契約決定，表單不重複定義）。 */
  const [visibility, setVisibility] = useState<GoalVisibility>('personal')
  const [errors, setErrors] = useState<GoalFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  /** 正在「存入／提出」的目標 id（存 id 不存物件，重新載入後仍指向最新資料）。 */
  const [depositGoalId, setDepositGoalId] = useState<string | null>(null)
  /** 目前展開存款歷史的目標 id（一次只展開一個，避免整頁太長）。 */
  const [expandedGoalId, setExpandedGoalId] = useState<string | null>(null)
  /** 存／提成功後遞增；已展開的歷史據此重新載入。 */
  const [historyVersion, setHistoryVersion] = useState(0)

  const walletData = useGoalWallets(ledgerId, wallets)
  const resolvedViewerUserId = useViewerUserId(viewerUserId)
  const walletById = useMemo(() => walletMap(walletData.wallets), [walletData.wallets])

  const depositGoal = goals.find((goal) => goal.id === depositGoalId) ?? null

  function clearError(field: GoalFormField) {
    setErrors((previous) => {
      if (previous[field] === undefined) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function updateField<K extends GoalFormField>(field: K, value: GoalFormDraft[K]) {
    setDraft((previous) => ({ ...previous, [field]: value }))
    clearError(field)
  }

  async function runCreate(): Promise<void> {
    if (submitting) return

    const result = validateGoalDraft(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }

    setSubmitting(true)
    setServerError(null)

    try {
      await goalRepo.create(ledgerId, {
        name: result.input.name,
        targetMinor: result.input.targetMinor,
        currency: result.input.currency,
        targetDate: result.input.targetDate,
        // 目標本身不綁錢包；每一筆存入／提出各自選錢包（方案 A）。
        linkedWalletId: null,
        visibility,
      })
      setDraft({ name: '', target: '', currency: draft.currency, targetDate: '' })
      setVisibility('personal')
      setErrors({})
      setFormOpen(false)
      setNotice(null)
      onChanged()
    } catch (caught) {
      setServerError(mutationErrorMessage('新增存錢目標', caught))
    } finally {
      setSubmitting(false)
    }
  }

  /** 開啟存入／提出表單：順便更新錢包清單，讓歸檔狀態是最新的。 */
  function openDeposit(goalId: string) {
    walletData.reload()
    setDepositGoalId(goalId)
  }

  function handleDepositSaved(action: '存入' | '提出', amountMinor: number, goal: Goal) {
    setDepositGoalId(null)
    setNotice(
      `已${action} ${formatMoney(Math.abs(amountMinor), goal.currency)}（${goal.name}）；` +
        '目標進度與錢包餘額已更新。',
    )
    setHistoryVersion((current) => current + 1)
    onChanged()
  }

  return (
    <SectionCard
      title="存錢目標"
      subtitle="進度＝已存 ÷ 目標金額。「存入／提出」會從選定的錢包實際扣款或把錢放回，並保留每筆紀錄。"
      action={{
        label: formOpen ? '收起' : '新增目標',
        onPress: () => {
          setFormOpen((previous) => !previous)
          setErrors({})
          setServerError(null)
        },
      }}
    >
      {notice === null ? null : <Text style={styles.notice}>{notice}</Text>}
      {walletData.error === null ? null : (
        <Text style={styles.warning}>{walletData.error}</Text>
      )}

      {goals.length === 0 ? (
        <EmptyState
          compact
          title="還沒有存錢目標"
          body="例如「旅行基金」「換手機」，設定目標金額後就能看進度。"
          actionLabel={formOpen ? undefined : '新增第一個目標'}
          onAction={
            formOpen
              ? undefined
              : () => {
                  setFormOpen(true)
                }
          }
        />
      ) : (
        <View style={styles.list}>
          {goals.map((goal) => (
            <GoalRow
              key={goal.id}
              goal={goal}
              wallets={walletById}
              viewerUserId={resolvedViewerUserId}
              viewerLabel={viewerLabel}
              partnerLabel={partnerLabel}
              historyOpen={expandedGoalId === goal.id}
              historyVersion={historyVersion}
              onToggleHistory={() =>
                setExpandedGoalId((current) => (current === goal.id ? null : goal.id))
              }
              onOpenDeposit={() => openDeposit(goal.id)}
            />
          ))}
        </View>
      )}

      {formOpen ? (
        <View style={styles.form}>
          {serverError === null ? null : (
            <View style={styles.serverError}>
              <Text style={styles.serverErrorText}>{serverError}</Text>
            </View>
          )}

          <TextField
            label="目標名稱"
            value={draft.name}
            onChangeText={(value) => updateField('name', value)}
            placeholder="例：旅行基金"
            maxLength={20}
            error={errors.name ?? null}
          />

          <TextField
            label="目標金額"
            value={draft.target}
            onChangeText={(value) => updateField('target', value)}
            placeholder="例：20000"
            keyboardType="decimal-pad"
            error={errors.target ?? null}
          />

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>目標可見性</Text>
            <ChoiceChips
              options={GOAL_VISIBILITY_OPTIONS}
              value={visibility}
              onChange={setVisibility}
              disabled={submitting}
            />
            <Text style={styles.hint}>{GOAL_VISIBILITY_HINT}</Text>
          </View>

          <SelectField
            label="幣別"
            value={draft.currency}
            options={currencyOptions()}
            onSelect={(value) => {
              if (value !== null) updateField('currency', value)
            }}
            disabled={submitting}
          />

          <DateTimeField
            label="期限（可留空）"
            mode="date"
            value={draft.targetDate}
            onChange={(value) => updateField('targetDate', value)}
            onClear={() => updateField('targetDate', '')}
            clearLabel="不設期限"
            hint="留空＝沒有期限"
            error={errors.targetDate ?? null}
          />

          <Button
            label="新增目標"
            onPress={() => {
              void runCreate()
            }}
            loading={submitting}
          />
        </View>
      ) : null}

      {depositGoal === null ? null : (
        <GoalDepositSheet
          goal={depositGoal}
          ledgerId={ledgerId}
          wallets={walletData.wallets}
          onClose={() => setDepositGoalId(null)}
          onSaved={(action, amountMinor) => {
            handleDepositSaved(action, amountMinor, depositGoal)
          }}
        />
      )}
    </SectionCard>
  )
}

interface GoalRowProps {
  readonly goal: Goal
  /** 含已歸檔：存款歷史需要顯示舊錢包名稱 */
  readonly wallets: ReadonlyMap<string, Wallet>
  readonly viewerUserId: string | null
  readonly viewerLabel: string
  readonly partnerLabel: string
  readonly historyOpen: boolean
  readonly historyVersion: number
  readonly onToggleHistory: () => void
  readonly onOpenDeposit: () => void
}

function GoalRow({
  goal,
  wallets,
  viewerUserId,
  viewerLabel,
  partnerLabel,
  historyOpen,
  historyVersion,
  onToggleHistory,
  onOpenDeposit,
}: GoalRowProps) {
  const ratio = goalProgressRatio(goal.savedMinor, goal.targetMinor)
  const achieved = goal.savedMinor >= goal.targetMinor && goal.targetMinor > 0
  const couple = isCoupleGoal(goal.visibility)

  return (
    <View style={styles.goal}>
      <View style={styles.goalHeader}>
        <View style={styles.goalTitleBlock}>
          <View style={styles.nameRow}>
            <Text style={styles.goalName}>{goal.name}</Text>
            <View
              style={[
                styles.visibilityBadge,
                couple ? styles.visibilityBadgeCouple : styles.visibilityBadgePersonal,
              ]}
            >
              <Text
                style={[
                  styles.visibilityLabel,
                  couple ? styles.visibilityLabelCouple : null,
                ]}
              >
                {goalVisibilityLabel(goal.visibility)}
              </Text>
            </View>
          </View>
          {goal.targetDate === null ? null : (
            <Text style={styles.meta}>期限 {formatDayHeading(goal.targetDate)}</Text>
          )}
        </View>
        {achieved ? (
          <View style={styles.achievedBadge}>
            <Text style={styles.achievedLabel}>已達成</Text>
          </View>
        ) : null}
      </View>

      <GoalProgress goalLabel={goal.name} ratio={ratio} />

      <Text style={styles.meta}>
        已存 {formatMoney(goal.savedMinor, goal.currency)}／目標{' '}
        {formatMoney(goal.targetMinor, goal.currency)}
      </Text>

      <View style={styles.actionRow}>
        <Button
          label="存入／提出"
          variant="secondary"
          onPress={onOpenDeposit}
          style={styles.actionButton}
        />
        <Button
          label={historyOpen ? '收起歷史' : '歷史'}
          variant="secondary"
          onPress={onToggleHistory}
          style={styles.actionButton}
        />
      </View>

      {historyOpen ? (
        <GoalHistory
          goalId={goal.id}
          currency={goal.currency}
          wallets={wallets}
          viewerUserId={viewerUserId}
          viewerLabel={viewerLabel}
          partnerLabel={partnerLabel}
          refreshToken={historyVersion}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  goal: { gap: spacing.sm },
  goalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  goalTitleBlock: { flex: 1, gap: 2 },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  goalName: { ...text.bodyLarge, fontWeight: '600' },
  meta: { ...text.caption },
  visibilityBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  visibilityBadgePersonal: { backgroundColor: colors.surfaceMuted },
  visibilityBadgeCouple: { backgroundColor: colors.primarySoft },
  visibilityLabel: { ...text.caption, color: colors.textMuted, fontWeight: '700' },
  visibilityLabelCouple: { color: colors.primary },
  achievedBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: colors.primarySoft,
  },
  achievedLabel: { ...text.caption, color: colors.primary, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  actionButton: { flex: 1, minHeight: 40 },
  notice: { ...text.caption, color: colors.success },
  warning: { ...text.caption, color: colors.danger },
  fieldGroup: { gap: spacing.xs },
  fieldLabel: { ...text.caption, color: colors.textMuted, fontWeight: '600' },
  hint: { ...text.caption },
  form: {
    gap: spacing.md,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  serverError: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  serverErrorText: { ...text.body, color: colors.danger },
})
