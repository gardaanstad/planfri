/**
 * A source as typed or pasted, made an https address: `www.vg.no/…` and
 * `http://…` take `https://`; anything with another scheme, or no dot in
 * its host, is left for the field to refuse.
 */
export function withHttps(typed: string) {
  const value = typed.trim();
  if (!value || /^https:\/\//i.test(value)) return value;
  if (/^http:\/\//i.test(value)) return `https://${value.slice(7)}`;
  if (/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#:].*)?$/u.test(value)) return `https://${value}`;
  return value;
}

/** A link as the site takes one: https, to a named host. */
export const httpsLink = (url: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(url);
