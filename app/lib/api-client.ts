"use client";
export async function apiRequest<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...options?.headers },
  });
  const data = await response.json().catch(() => null);
  // A long answer's failure comes with the 200 sent before it (`heldJson`).
  if (!response.ok || data?.failed)
    throw new Error(
      data?.error || data?.message || "Noe gikk galt. Prøv igjen.",
    );
  return data as T;
}
/**
 * The server's message for a failed request, or `fallback`. A request that
 * never reached it (offline, or the connection dropped) says so in
 * Norwegian, never as the browser's own words ("Failed to fetch", "Load
 * failed", "NetworkError when attempting to fetch resource").
 */
export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError || (error instanceof Error && error.name === "AbortError"))
    return "Fikk ikke kontakt med Planfri. Sjekk nettet og prøv igjen.";
  return error instanceof Error ? error.message : fallback;
}
