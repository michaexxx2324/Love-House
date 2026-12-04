/**
 * 樂觀鎖（PROJECT.md §6.2）
 *
 * 規則：寫入時帶上讀取時的 version；伺服器版本不同就拒絕並讓使用者選擇。
 * 這裡只放純邏輯，實際的版本比對在 repository／SQL 層。
 */

export class ConflictError extends Error {
  readonly entityId: string
  readonly expectedVersion: number
  readonly actualVersion: number

  constructor(entityId: string, expectedVersion: number, actualVersion: number) {
    super(`Version conflict on ${entityId}: expected ${expectedVersion}, found ${actualVersion}`)
    this.name = 'ConflictError'
    this.entityId = entityId
    this.expectedVersion = expectedVersion
    this.actualVersion = actualVersion
  }
}

/** 版本不符就拋 ConflictError；相符則回傳下一個版本號。 */
export function nextVersion(entityId: string, current: number, expected: number): number {
  if (!Number.isInteger(current) || !Number.isInteger(expected)) {
    throw new Error('version must be an integer')
  }
  if (current !== expected) {
    throw new ConflictError(entityId, expected, current)
  }
  return current + 1
}
