/**
 * 旅行帳本的查詢日期範圍。
 *
 * 旅行帳本一本只屬於一趟旅行，所以畫面要拿「這本帳」的全部交易，
 * 不能只用起訖日過濾——機票、住宿常在出發前就付款，記在旅行帳本裡。
 * 起訖日只用於顯示與「進行中／已結束」判斷。
 *
 * repo 的 listByRange 是唯一可用的查詢介面（types.ts），所以用夠寬的範圍代替全表查詢。
 */
export const TRIP_LEDGER_RANGE_START = '1970-01-01'
export const TRIP_LEDGER_RANGE_END = '9999-12-31'
