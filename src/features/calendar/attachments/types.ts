/**
 * 附件介面的共用型別。
 */

/** 表單內「已選但未上傳」的相片（原圖仍在本機，按儲存才壓縮上傳）。 */
export interface StagedPhoto {
  /** 表單內的唯一鍵；用計數器產生，不依賴檔案路徑（同一張相片可被選兩次） */
  readonly id: string
  /** 本機原圖 URI */
  readonly uri: string
}
