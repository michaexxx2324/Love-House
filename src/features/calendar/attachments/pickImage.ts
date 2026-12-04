import * as ImagePicker from 'expo-image-picker'

import { permissionDeniedMessage } from './errors'

/**
 * 相片來源的兩個入口：拍照、從相簿選（PROJECT.md §4.1「註釋＋附件」）。
 *
 * 設計原則（依 B 的容錯要求，§3）：
 * - 權限被拒絕時回傳「看得懂、知道下一步怎麼做」的中文原因，不靜默失敗；
 * - 使用者自己按取消不算錯誤（reason = 'cancelled'），介面不該跳紅字；
 * - 這裡只負責挑檔案，不壓縮、不上傳；壓縮由 compress.ts、上傳由 repo 負責。
 */

export type ImagePickerSource = 'camera' | 'library'

export interface PickedImage {
  readonly uri: string
  readonly width: number
  readonly height: number
  readonly mimeType: string | null
}

export type PickImageFailureReason = 'cancelled' | 'permission' | 'unavailable'

export type PickImageResult =
  | { readonly ok: true; readonly image: PickedImage }
  | {
      readonly ok: false
      readonly reason: PickImageFailureReason
      readonly message: string
    }

/**
 * 選擇器選項。
 *
 * quality 設 1：這裡不順便壓縮，交給 compress.ts 統一處理；
 * 若在選擇器先壓一次，iOS 端可能把 PNG 轉成 JPEG 後再被壓第二次，畫質白掉。
 * allowsEditing 設 false：事件相片不需要裁切，多一步只會讓流程變慢。
 */
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  allowsEditing: false,
  allowsMultipleSelection: false,
  quality: 1,
  exif: false,
}

function detailOf(caught: unknown): string {
  if (caught instanceof Error) return caught.message
  if (typeof caught === 'string') return caught
  return '未知錯誤'
}

/** 相機權限：先查、需要才請求；回傳 null 表示已授權，否則回傳中文原因。 */
async function cameraPermissionDenial(): Promise<string | null> {
  try {
    let permission = await ImagePicker.getCameraPermissionsAsync()
    if (!permission.granted) {
      permission = await ImagePicker.requestCameraPermissionsAsync()
    }
    if (permission.granted) return null
    return permissionDeniedMessage(permission.canAskAgain)
  } catch (caught) {
    return `無法取得相機權限：${detailOf(caught)}`
  }
}

/**
 * 相簿權限。
 *
 * iOS 的「有限存取」（limited）也算可用：使用者只授權部分相片時，
 * 系統選擇器仍能挑到授權範圍內的相片，不該擋住。
 */
async function libraryPermissionDenial(): Promise<string | null> {
  try {
    let permission = await ImagePicker.getMediaLibraryPermissionsAsync()
    if (!permission.granted && permission.accessPrivileges !== 'limited') {
      permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
    }
    if (permission.granted || permission.accessPrivileges === 'limited') return null
    return permissionDeniedMessage(permission.canAskAgain)
  } catch (caught) {
    return `無法取得相簿權限：${detailOf(caught)}`
  }
}

async function launchPicker(source: ImagePickerSource): Promise<PickImageResult> {
  try {
    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
        : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS)

    if (result.canceled) {
      return { ok: false, reason: 'cancelled', message: '已取消選擇相片。' }
    }

    const asset = result.assets[0]
    if (asset === undefined) {
      return {
        ok: false,
        reason: 'unavailable',
        message: '系統沒有回傳相片，請再試一次。',
      }
    }

    return {
      ok: true,
      image: {
        uri: asset.uri,
        width: asset.width,
        height: asset.height,
        mimeType: asset.mimeType ?? null,
      },
    }
  } catch (caught) {
    const detail = detailOf(caught)
    if (/permission/i.test(detail)) {
      return { ok: false, reason: 'permission', message: permissionDeniedMessage(false) }
    }
    return {
      ok: false,
      reason: 'unavailable',
      message: `開啟相片選擇器失敗：${detail}`,
    }
  }
}

/** 拍照。權限被拒時回傳可讀的中文原因。 */
export async function pickFromCamera(): Promise<PickImageResult> {
  const denial = await cameraPermissionDenial()
  if (denial !== null) {
    return { ok: false, reason: 'permission', message: denial }
  }
  return launchPicker('camera')
}

/** 從相簿選。權限被拒時回傳可讀的中文原因。 */
export async function pickFromLibrary(): Promise<PickImageResult> {
  const denial = await libraryPermissionDenial()
  if (denial !== null) {
    return { ok: false, reason: 'permission', message: denial }
  }
  return launchPicker('library')
}

/** 依來源分派；介面只需要一個按鈕處理函式時用這個。 */
export async function pickImage(source: ImagePickerSource): Promise<PickImageResult> {
  return source === 'camera' ? pickFromCamera() : pickFromLibrary()
}
