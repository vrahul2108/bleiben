import { API_BASE_URL } from "./config";
import type { SessionStore } from "./session";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Json = any;

export class ApiException extends Error {
  statusCode?: number;
  /** Decoded error body, e.g. `retry_after` or `missing`. */
  body?: Record<string, Json> | null;
  constructor(message: string, statusCode?: number, body?: Record<string, Json> | null) {
    super(message);
    this.statusCode = statusCode;
    this.body = body;
  }
  toString() {
    return this.message;
  }
}

/** Error text for anything thrown by an API call (the `{detail}` message). */
export function errorText(e: unknown): string {
  if (e instanceof ApiException) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export class ApiClient {
  constructor(public session: SessionStore) {}

  private refreshing: Promise<Json | null> | null = null;

  /**
   * Swaps the HttpOnly refresh cookie for a new access token. Calls made at
   * the same moment share one request. Returns the session body, or null when
   * the browser is no longer signed in.
   */
  refresh(): Promise<Json | null> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const data = await this.send("POST", "/api/auth/refresh", {}, false, false);
          this.session.setToken(data.access_token);
          return data;
        } catch (e) {
          if (e instanceof ApiException && e.statusCode === 401) return null;
          throw e;
        } finally {
          this.refreshing = null;
        }
      })();
    }
    return this.refreshing;
  }

  /** Revokes this browser's session on the server and drops the cookie. */
  async logout() {
    try {
      await this.send("POST", "/api/auth/logout", {}, false, false);
    } catch {
      /* offline: the token is dropped locally anyway */
    }
  }

  private headers(auth = true): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json", "X-Bleiben-Client": this.session.client };
    if (auth && this.session.token) {
      h["Authorization"] = `Bearer ${this.session.token}`;
      if (this.session.activeOrgId != null) h["X-Org-Id"] = String(this.session.activeOrgId);
    }
    return h;
  }

  get(path: string): Promise<Json> {
    return this.send("GET", path);
  }
  post(path: string, body: Record<string, Json>, opts: { auth?: boolean } = {}): Promise<Json> {
    return this.send("POST", path, body, opts.auth ?? true);
  }
  patch(path: string, body: Record<string, Json>): Promise<Json> {
    return this.send("PATCH", path, body);
  }
  put(path: string, body: Record<string, Json>): Promise<Json> {
    return this.send("PUT", path, body);
  }
  async delete(path: string): Promise<void> {
    await this.send("DELETE", path);
  }

  private async send(method: string, path: string, body?: Record<string, Json>, auth = true, retry = true): Promise<Json> {
    let res: Response;
    const go = () =>
      fetch(`${API_BASE_URL}${path}`, {
        method,
        headers: this.headers(auth),
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "same-origin",
      });
    try {
      res = await go();
      // Access tokens last minutes; renew once and repeat the call.
      if (res.status === 401 && auth && retry && this.session.token) {
        if (await this.refresh()) res = await go();
      }
    } catch (e) {
      if (e instanceof ApiException) throw e;
      throw new ApiException("Cannot reach the Bleiben API");
    }
    const text = await res.text();
    if (res.status === 204 || text.length === 0) {
      if (res.status >= 400) throw new ApiException(`Request failed (${res.status})`, res.status);
      return null;
    }
    let decoded: Json;
    try {
      decoded = JSON.parse(text);
    } catch {
      decoded = text;
    }
    if (res.status >= 400) {
      const map = decoded && typeof decoded === "object" && !Array.isArray(decoded) ? decoded : null;
      const message = map?.detail != null ? String(map.detail) : `Request failed (${res.status})`;
      throw new ApiException(message, res.status, map);
    }
    return decoded;
  }
}
