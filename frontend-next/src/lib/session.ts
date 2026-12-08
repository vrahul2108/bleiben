/** Persists the signed-in session and a few client-side preferences (localStorage). */
/** Storage keys; the admin panel uses its own prefix so its session never leaks into the host site. */
function keys(prefix: string) {
  return {
    token: `${prefix}token`,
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

  /** `prefix` "bleiben_" for the host site, "bleiben_admin_" for the admin panel. */
  constructor(prefix = "bleiben_") {
    this.K = keys(prefix);
  }

  get isSignedIn() {
    return !!this.token;
  }

  load() {
    this.token = read(this.K.token);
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
    write(this.K.token, v.token);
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

  clear() {
    this.token = this.name = this.email = this.phone = null;
    this.activeOrgId = null;
    for (const k of [this.K.token, this.K.name, this.K.email, this.K.phone, this.K.org]) write(k, null);
  }
}
