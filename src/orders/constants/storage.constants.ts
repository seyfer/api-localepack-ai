/**
 * Storage constants for file paths.
 *
 * All paths are derived from orderUUID and other order properties.
 * No need to store paths in the database.
 */
export const STORAGE = {
  // Bucket names (should match Supabase storage bucket names)
  USER_UPLOAD_BUCKET: 'user_upload',
  READY_PACK_BUCKET: 'ready_pack',

  // File names
  ZIP_FILENAME: 'localepack.zip',
} as const;

/**
 * Get the source file path for an order.
 * @param orderUUID - The order UUID
 * @param sourceLanguage - The detected source language (e.g., 'en')
 * @returns Path like '{orderUUID}/en.json'
 */
export function getSourceFilePath(
  orderUUID: string,
  sourceLanguage: string,
): string {
  return `${orderUUID}/${sourceLanguage}.json`;
}

/**
 * Get the ZIP file path for an order.
 * @param orderUUID - The order UUID
 * @returns Path like '{orderUUID}/localepack.zip'
 */
export function getZipFilePath(orderUUID: string): string {
  return `${orderUUID}/${STORAGE.ZIP_FILENAME}`;
}
