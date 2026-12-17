/**
 * The signed-in session. The access token lives only in memory; the refresh
 * token is an HttpOnly cookie the page can't read (report SEC-7). localStorage
 * keeps display details and a "was signed in" hint so guests skip the refresh call.
 */
/** Storage keys; the admin panel uses its own prefix so its session never leaks into the host site. */
function keys(prefix: string) {
  return {
    legacyToken: `${prefix}token`,
    hint: `${prefix}signed_in`,
    name: `${prefix}name`,
    email: `${prefix}email`,
    phone: `${prefix}phone`,
    org: `${prefix}active_org`,
    invite: `${prefix}pending_invite`,
  };
}

function read(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null | undefined) {
  if (typeof window === "undefined") return;
  try {
    if (value == null || value === "") window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export class SessionStore {
  token: string | null = null;
  name: string | null = null;
  email: string | null = null;
  phone: string | null = null;
  /** Organisation used for org-scoped requests (sent as `X-Org-Id`). */
  activeOrgId: number | null = null;
  /** Invite token from an emailed link, kept until the user has signed in. */
  pendingInviteToken: string | null = null;
  private K: ReturnType<typeof keys>;

  /** Sent as X-Bleiben-Client so the API picks this area's refresh cookie. */
  readonly client: "web" | "web-admin";

  /** `prefix` "bleiben_" for the host site, "bleiben_admin_" for the admin panel. */
  constructor(prefix = "bleiben_") {
    this.K = keys(prefix);
    this.client = prefix === "bleiben_admin_" ? "web-admin" : "web";
  }

  /** True if this browser had a session last time (the cookie may still be valid). */
  get mayHaveSession() {
    return read(this.K.hint) === "1";
  }

  get isSignedIn() {
    return !!this.token;
  }

  load() {
    // Tokens were kept in localStorage before; never again.
    write(this.K.legacyToken, null);
    this.token = null;
    this.name = read(this.K.name);
    this.email = read(this.K.email);
    this.phone = read(this.K.phone);
    const org = read(this.K.org);
    this.activeOrgId = org ? Number(org) : null;
    this.pendingInviteToken = read(this.K.invite);
  }

  save(v: { token: string; name?: string | null; email?: string | null; phone?: string | null }) {
    this.token = v.token;
    this.name = v.name ?? null;
    this.email = v.email ?? null;
    this.phone = v.phone ?? null;
    write(this.K.hint, "1");
    write(this.K.name, this.name);
    write(this.K.email, this.email);
    write(this.K.phone, this.phone);
  }

  setActiveOrg(orgId: number | null) {
    this.activeOrgId = orgId;
    write(this.K.org, orgId == null ? null : String(orgId));
  }

  setPendingInvite(token: string | null) {
    this.pendingInviteToken = token;
    write(this.K.invite, token);
  }

  /** A fresh access token from /api/auth/refresh (memory only). */
  setToken(token: string) {
    this.token = token;
  }

  clear() {
    this.token = this.name = this.email = this.phone = null;
    this.activeOrgId = null;
    for (const k of [this.K.legacyToken, this.K.hint, this.K.name, this.K.email, this.K.phone, this.K.org]) write(k, null);
  }
}
