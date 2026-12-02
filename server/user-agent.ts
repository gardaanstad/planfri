/**
 * Whether a browser is a phone, as `userAgent(…).device.type === "mobile"`
 * from next/server reads it (ua-parser-js): phones, not tablets.
 */
export function isMobile(ua: string | undefined | null) {
  if (!ua) return false;
  if (/iPad|Tablet|PlayBook|Kindle|Silk|SM-T\d|Nexus (?:7|9|10)\b/i.test(ua)) return false;
  return /iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|BlackBerry|BB10|Opera Mini|Mobile Safari|\bMobi/i.test(ua);
}
