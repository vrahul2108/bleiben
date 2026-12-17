/**
 * The browser calls the API on this site's own origin; next.config.ts proxies
 * /api and /media to the backend (API_PROXY_TARGET). That keeps the sign-in
 * cookie first-party and HttpOnly whatever domains the two run on.
 */
export const API_BASE_URL = "";

/** Full URL for a stored media path such as /media/avatars/abc.png. */
export function mediaUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  return `${API_BASE_URL}${path}`;
}
