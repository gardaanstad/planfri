/**
 * Whether a browser is a phone, as ua-parser-js reads it (`device.type ===
 * "mobile"`, as Next.js's `userAgent()` gave it): phones, not tablets.
 */
export function isMobile(ua: string | undefined | null) {
  if (!ua) return false;
  if (/iPad|Tablet|PlayBook|Kindle|Silk|SM-T\d|Nexus (?:7|9|10)\b/i.test(ua)) return false;
  return /iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|BlackBerry|BB10|Opera Mini|Mobile Safari|\bMobi/i.test(ua);
}
