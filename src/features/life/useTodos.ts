import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { listCoupleMemberIds } from '../../data/repos/couple'
import { todoRepo } from '../../data/repos/todos'
import type { NewTodo, Todo } from '../../data/repos/types'
import { mutationErrorMessage } from './errors'

/**
 * 待辦清單的資料載入與寫入（PROJECT.md §4.3、§6.2 同步策略）。
 *
 * 沿用 M1–M3 的做法：
 * - 進畫面載入一次、下拉重新整理；不常駐連線（§6.12）。
 * - 寫入採樂觀鎖：帶回讀取時的 version；衝突時顯示「這筆已被改過」並重新載入，
 *   不自動覆蓋（§6.2、S5）。
 * - 寫入成功直接用 repository 回傳的那一列更新本機清單，不必再拉一次網路；
 *   清單很小，這樣勾選才有即時感。
 *
 * 成員清單（指派對象）失敗不算致命：退回「只知道目前使用者」的模式，
 * 仍然可以新增、勾選、刪除，只是暫時不能指派給對方。
 */

export type TodosStatus = 'loading' | 'ready' | 'error'

export type TodoWriteAction = '新增待辦' | '修改待辦' | '勾選待辦' | '刪除待辦'

export interface UseTodosResult {
  readonly status: TodosStatus
  readonly todos: readonly Todo[]
  /** 首次載入或重新整理失敗的訊息（已有資料時只當橫幅）。 */
  readonly error: string | null
  /** 寫入失敗的訊息（例如版本衝突）。 */
  readonly actionError: string | null
  readonly refreshing: boolean
  readonly viewerUserId: string | null
  /** 目前配對的成員 id（最多兩個）；載入失敗時為空陣列。 */
  readonly memberIds: readonly string[]
  /** 對方 id：拿不到成員清單或尚未配對時為 null。 */
  readonly partnerUserId: string | null
  readonly reload: (mode?: 'initial' | 'refresh') => void
  readonly dismissActionError: () => void
  /** 成功回傳 true；失敗已寫入 actionError。 */
  readonly createTodo: (input: NewTodo) => Promise<boolean>
  readonly updateTodo: (id: string, input: NewTodo, expectedVersion: number) => Promise<boolean>
  readonly setTodoDone: (id: string, done: boolean, expectedVersion: number) => Promise<boolean>
  readonly removeTodo: (id: string, expectedVersion: number) => Promise<boolean>
}

interface LoadState {
  readonly status: TodosStatus
  readonly todos: readonly Todo[]
  readonly error: string | null
}

const INITIAL_STATE: LoadState = { status: 'loading', todos: [], error: null }

export function useTodos(viewerUserId: string | null): UseTodosResult {
  const [state, setState] = useState<LoadState>(INITIAL_STATE)
  const [memberIds, setMemberIds] = useState<readonly string[]>([])
  const [actionError, setActionError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const requestId = useRef(0)

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    requestId.current += 1
    const currentRequest = requestId.current

    if (mode === 'initial') {
      setState(INITIAL_STATE)
    } else {
      setRefreshing(true)
    }

    try {
      const [todos, members] = await Promise.all([
        todoRepo.list(),
        // 成員清單只影響「指派給對方」；失敗時降級，不讓整頁失敗。
        listCoupleMemberIds().catch((): readonly string[] => []),
      ])

      // 重新整理時舊回應不可覆蓋新狀態。
      if (requestId.current !== currentRequest) return

      setState({ status: 'ready', todos, error: null })
      setMemberIds(members)
    } catch (caught) {
      if (requestId.current !== currentRequest) return

      setState((previous) => ({
        // 已有資料時保留清單，只顯示錯誤橫幅。
        status: previous.status === 'ready' ? 'ready' : 'error',
        todos: previous.status === 'ready' ? previous.todos : [],
        error: mutationErrorMessage('讀取待辦', caught),
      }))
    } finally {
      if (requestId.current === currentRequest) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load('initial')

    return () => {
      // 讓進行中的請求作廢，避免舊資料覆蓋新狀態。
      requestId.current += 1
      setRefreshing(false)
    }
  }, [load])

  const reload = useCallback(
    (mode: 'initial' | 'refresh' = 'refresh') => {
      void load(mode)
    },
    [load],
  )

  const dismissActionError = useCallback(() => setActionError(null), [])

  /** 寫入包裝：統一錯誤訊息；版本衝突時順手重新載入，讓畫面回到最新版本。 */
  const runWrite = useCallback(
    async (action: TodoWriteAction, write: () => Promise<void>): Promise<boolean> => {
      setActionError(null)
      try {
        await write()
        return true
      } catch (caught) {
        setActionError(mutationErrorMessage(action, caught))
        // 衝突代表本機版本已過期；重新載入才可能再次成功。
        void load('refresh')
        return false
      }
    },
    [load],
  )

  /** 寫入成功後的本機更新：一律回到 ready，讓「先寫入、後載入失敗」也能看到結果。 */
  const replaceTodos = useCallback(
    (update: (todos: readonly Todo[]) => readonly Todo[]) => {
      setState((previous) => ({
        status: 'ready',
        todos: update(previous.todos),
        error: null,
      }))
    },
    [],
  )

  const createTodo = useCallback(
    (input: NewTodo) =>
      runWrite('新增待辦', async () => {
        const created = await todoRepo.create(input)
        replaceTodos((todos) => [...todos, created])
      }),
    [replaceTodos, runWrite],
  )

  const updateTodo = useCallback(
    (id: string, input: NewTodo, expectedVersion: number) =>
      runWrite('修改待辦', async () => {
        const updated = await todoRepo.update(id, input, expectedVersion)
        replaceTodos((todos) => todos.map((todo) => (todo.id === id ? updated : todo)))
      }),
    [replaceTodos, runWrite],
  )

  const setTodoDone = useCallback(
    (id: string, done: boolean, expectedVersion: number) =>
      runWrite('勾選待辦', async () => {
        const updated = await todoRepo.setDone(id, done, expectedVersion)
        replaceTodos((todos) => todos.map((todo) => (todo.id === id ? updated : todo)))
      }),
    [replaceTodos, runWrite],
  )

  const removeTodo = useCallback(
    (id: string, expectedVersion: number) =>
      runWrite('刪除待辦', async () => {
        await todoRepo.remove(id, expectedVersion)
        replaceTodos((todos) => todos.filter((todo) => todo.id !== id))
      }),
    [replaceTodos, runWrite],
  )

  const partnerUserId = useMemo(() => {
    if (viewerUserId === null) return null
    return memberIds.find((id) => id !== viewerUserId) ?? null
  }, [memberIds, viewerUserId])

  return {
    status: state.status,
    todos: state.todos,
    error: state.error,
    actionError,
    refreshing,
    viewerUserId,
    memberIds,
    partnerUserId,
    reload,
    dismissActionError,
    createTodo,
    updateTodo,
    setTodoDone,
    removeTodo,
  }
}
