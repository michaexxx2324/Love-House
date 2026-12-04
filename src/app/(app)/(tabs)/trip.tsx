import { router, useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'

import type { Trip, TripDraft } from '../../../data/repos/types'
import { tripRepo } from '../../../data/repos/trips'
import { TripCard } from '../../../features/ledger/trip/TripCard'
import { TripForm } from '../../../features/ledger/trip/TripForm'
import { errorMessage } from '../../../features/ledger/trip/errors'
import { dateStatusOf, todayDateKey } from '../../../features/ledger/trip/format'
import { useTripList } from '../../../features/ledger/trip/useTripList'
import { Button } from '../../../ui/components/Button'
import { Loading } from '../../../ui/components/Loading'
import { Screen } from '../../../ui/components/Screen'
import { colors } from '../../../ui/tokens/colors'
import { radius, spacing } from '../../../ui/tokens/spacing'
import { text } from '../../../ui/tokens/typography'

/**
 * 旅行分頁 — 旅行總覽（PROJECT.md §4.2.3、§4.2.7）。
 *
 * 畫面結構：
 * 1. 標題列＋「新增旅行」
 * 2. 進行中／已結束兩區（用日期判斷，不信任資料庫的 status）
 * 3. 每張旅行卡：名稱、地點、起訖日、總支出（排除轉帳與未確認 OCR）、預算使用率
 * 4. 點卡片 → /trip/[tripId]；新增旅行 → TripForm
 *
 * 旅行帳本是兩人共用，可見性由 RLS 處理（§4.2.8），這裡不做任何前端過濾。
 * 兩機同步沿用下拉重新整理（§6.2）；從詳情頁編輯旅行（例如補上結束日）返回時，
 * 這裡會自動重新整理，避免總覽還顯示舊的「進行中／已結束」。
 */
export default function TripScreen() {
  const [today] = useState(() => todayDateKey())
  const { status, rows, error, refreshing, reload } = useTripList()

  /** 首次 focus 由 useTripList 的 initial load 負責，不重複打一次。 */
  const firstFocus = useRef(true)
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false
        return
      }
      reload('refresh')
    }, [reload]),
  )

  const [formOpen, setFormOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const ongoing = rows.filter((row) => dateStatusOf(row.trip, today) === 'ongoing')
  const finished = rows.filter((row) => dateStatusOf(row.trip, today) === 'finished')

  function openForm() {
    setFormError(null)
    setFormOpen(true)
  }

  function handleOpenTrip(trip: Trip) {
    router.push(`/trip/${trip.id}`)
  }

  async function handleCreateTrip(draft: TripDraft): Promise<void> {
    setSubmitting(true)
    setFormError(null)

    try {
      await tripRepo.create(draft)
      setFormOpen(false)
      reload('refresh')
    } catch (caught) {
      setFormError(`建立旅行失敗：${errorMessage(caught)}`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Screen testID="trip-screen">
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.title}>旅行</Text>
            <Text style={styles.subtitle}>
              所有旅行共用旅行帳本；旅行支出不併入月度收支，但會扣對應錢包餘額。
            </Text>
          </View>
        </View>

        <Button label="新增旅行" onPress={openForm} />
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
            onRefresh={() => reload('refresh')}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surface}
          />
        }
      >
        {status === 'loading' ? (
          <Loading label="讀取旅行中…" />
        ) : status === 'error' ? (
          <View style={styles.stateBlock}>
            <Text style={styles.stateTitle}>讀取旅行失敗</Text>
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
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => reload('refresh')}
                >
                  <Text style={styles.errorBannerAction}>重試</Text>
                </Pressable>
              </View>
            ) : null}

            {rows.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>還沒有旅行</Text>
                <Text style={styles.emptyBody}>
                  建立第一趟旅行，就能用兩人共用的旅行帳本記旅費；外幣、分攤與結算都在裡面。
                </Text>
              </View>
            ) : (
              <>
                {ongoing.length > 0 ? (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>進行中</Text>
                    {ongoing.map((row) => (
                      <TripCard
                        key={row.trip.id}
                        trip={row.trip}
                        totalMinor={row.totalMinor}
                        expenseCount={row.expenseCount}
                        today={today}
                        onPress={handleOpenTrip}
                      />
                    ))}
                  </View>
                ) : null}

                {finished.length > 0 ? (
                  <View style={styles.section}>
                    <Text style={styles.sectionTitle}>已結束</Text>
                    {finished.map((row) => (
                      <TripCard
                        key={row.trip.id}
                        trip={row.trip}
                        totalMinor={row.totalMinor}
                        expenseCount={row.expenseCount}
                        today={today}
                        onPress={handleOpenTrip}
                      />
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </>
        )}
      </ScrollView>

      {formOpen ? (
        <TripForm
          submitting={submitting}
          serverError={formError}
          onCancel={() => {
            if (!submitting) setFormOpen(false)
          }}
          onSubmit={(draft) => {
            return handleCreateTrip(draft)
          }}
        />
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { gap: spacing.md, paddingTop: spacing.lg, paddingBottom: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  titleBlock: { flex: 1, gap: spacing.xs },
  title: { ...text.heading },
  subtitle: { ...text.caption },
  body: { flex: 1 },
  bodyContent: { flexGrow: 1, gap: spacing.lg, paddingBottom: spacing.xxl },
  section: { gap: spacing.sm },
  sectionTitle: { ...text.title, marginBottom: spacing.xs },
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
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  errorBannerText: { ...text.caption, color: colors.danger, flex: 1 },
  errorBannerAction: { ...text.caption, color: colors.danger, fontWeight: '700' },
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
})
