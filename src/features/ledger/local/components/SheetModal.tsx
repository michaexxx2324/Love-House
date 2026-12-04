/**
 * 這個外框已於 2026-12-04 移到 `src/ui/components/SheetModal.tsx`。
 *
 * 為什麼移：生活模組（M4.1 待辦）也要用同一個底部抽屜，而
 * §8 架構紀律 1 規定 features/* 不得互相 import，共用 UI 要下沉到 ui/。
 *
 * 為什麼保留這個檔：既有 6 個 ledger 表單用這個路徑 import；
 * 這裡改成 re-export，行為只有一份實作，不會兩邊各自漂移。
 * 新程式請直接 import `ui/components/SheetModal`。
 */
export { SheetModal } from '../../../../ui/components/SheetModal'
