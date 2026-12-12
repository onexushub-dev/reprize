/** R2 refuses presigned URLs valid for more than 7 days (604800 s); kept-alive shares (event recordings) live for weeks. */
export const MAX_PRESIGN_SECONDS = 6 * 86400;

/**
 * Seconds a clip address is valid: what is left of the share (at least 60), never more than 6 days. The app asks for
 * fresh addresses each time it looks at the recording.
 */
export function presignSeconds(expiresAt: string, now: number): number {
  const left = Math.floor((Date.parse(expiresAt) - now) / 1000);
  return Math.min(MAX_PRESIGN_SECONDS, Math.max(60, left));
}
