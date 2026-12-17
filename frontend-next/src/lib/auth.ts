import { ApiClient, ApiException, Json } from "./api";
import { SessionStore } from "./session";

/** Roles in an organisation, mirroring the API's role matrix. */
export type OrgRoleValue = "owner" | "manager" | "staff" | "read_only";

export const ORG_ROLES: { value: OrgRoleValue; label: string; description: string }[] = [
  { value: "owner", label: "Owner", description: "Full control, including billing and owners" },
  { value: "manager", label: "Manager", description: "Runs properties and the team, except owners and billing" },
  { value: "staff", label: "Staff", description: "Handles day-to-day bookings and stays" },
  { value: "read_only", label: "Read-only", description: "Can view everything but change nothing" },
];

export function roleFromApi(v: string | null | undefined): OrgRoleValue {
  return (ORG_ROLES.find((r) => r.value === v)?.value ?? "read_only") as OrgRoleValue;
}
export const roleLabel = (v: string) => ORG_ROLES.find((r) => r.value === v)?.label ?? "Read-only";
export const roleDescription = (v: string) => ORG_ROLES.find((r) => r.value === v)?.description ?? "";

export class Membership {
  constructor(
    public orgId: number,
    public orgName: string,
    public role: OrgRoleValue,
    public permissions: Set<string>,
  ) {}
  can(permission: string) {
    return this.permissions.has(permission);
  }
  static fromJson(j: Json) {
    return new Membership(j.org_id as number, (j.org_name as string) ?? "", roleFromApi(j.role), new Set<string>((j.permissions as string[]) ?? []));
  }
}

/** Result of asking for an OTP. */
export interface CodeSent {
  sentTo: string;
  resendIn: number;
  /** Only present when the API runs without an SMS/email provider (dev). */
  devCode?: string | null;
  /** "email" or "phone": where the OTP was sent. */
  channel: string;
}
export const codeSentFromJson = (j: Json): CodeSent => ({
  sentTo: j?.sent_to ?? "",
  resendIn: j?.resend_in ?? 60,
  devCode: j?.dev_code ?? null,
  channel: j?.channel ?? "email",
});

/** The signed-in user's account details (Account settings). */
export interface AccountUser {
  name: string;
  email?: string | null;
  phone?: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  /** Server path of the profile photo (e.g. /media/avatars/abc.png). */
  avatarUrl?: string | null;
  /** Personal info fields (first_name, last_name, city, about, …). */
  profile: Record<string, Json>;
}
export const emptyAccount: AccountUser = { name: "", emailVerified: false, phoneVerified: false, profile: {} };
export const accountFromJson = (j: Json): AccountUser => ({
  name: j?.name ?? "",
  email: j?.email ?? null,
  phone: j?.phone ?? null,
  emailVerified: j?.email_verified ?? false,
  phoneVerified: j?.phone_verified ?? false,
  avatarUrl: j?.avatar_url ?? null,
  profile: j?.profile ?? {},
});
export const accountField = (a: AccountUser, key: string) => (a.profile[key] as string) ?? "";

/**
 * Session state: sign-in (email / phone OTP), the user's account details,
 * their organisations, and which one is active. (Port of AuthController.)
 */
export class AuthController {
  busy = false;
  error: string | null = null;
  memberships: Membership[] = [];
  account: AccountUser = emptyAccount;
  /** Which screen the API suggests after an error ("login" or "signup"). */
  suggestedAction: string | null = null;
  /** One-off message about an invite (joined, or why it failed). */
  inviteNotice: string | null = null;
  /** True once the stored session has been checked on start-up. */
  ready = false;

  private listeners = new Set<() => void>();
  version = 0;

  constructor(
    public api: ApiClient,
    public session: SessionStore,
    /** "admin" only for the /admin panel; a superadmin is never signed in on the host site. */
    public area: "host" | "admin" = "host",
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getVersion = () => this.version;
  notify() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  get isSignedIn() {
    return this.session.isSignedIn;
  }
  get displayName() {
    return this.session.name ? this.session.name : (this.session.email ?? this.session.phone ?? "Guest");
  }
  get email() {
    return this.session.email ?? "";
  }
  get phone() {
    return this.session.phone ?? "";
  }

  /** The organisation the app is working in, if any. */
  get activeMembership(): Membership | null {
    if (this.memberships.length === 0) return null;
    return this.memberships.find((m) => m.orgId === this.session.activeOrgId) ?? this.memberships[0];
  }

  // ── Start-up ──
  async init() {
    this.session.load();
    // Team invite links land here (?invite_token=…); accepted once signed in.
    if (typeof window !== "undefined") {
      const invite = new URLSearchParams(window.location.search).get("invite_token");
      if (invite) this.rememberInvite(invite);
    }
    if (this.session.mayHaveSession) {
      try {
        if (!(await this.api.refresh())) this.session.clear();
      } catch {
        // Offline: stay signed out until the next load.
      }
    }
    if (this.session.isSignedIn) await this.loadProfile();
    this.ready = true;
    this.notify();
  }

  // ── Sign-in ──
  requestSignupOtp(v: { name: string; email: string; phone?: string; countryCode?: string }) {
    return this.run(async () => {
      const data = await this.api.post(
        "/api/auth/signup/request-otp",
        { name: v.name, email: v.email, ...(v.phone ? { phone: v.phone } : {}), country_code: v.countryCode ?? "+91" },
        { auth: false },
      );
      return codeSentFromJson(data);
    });
  }

  async verifySignupOtp(v: { email: string; code: string }) {
    const ok = await this.run(async () => {
      const data = await this.api.post("/api/auth/signup/verify-otp", { email: v.email, code: v.code, ...this.inviteParam }, { auth: false });
      await this.applySession(data);
      return true;
    });
    return ok ?? false;
  }

  requestLoginOtp(v: { identifier: string; countryCode?: string }) {
    return this.run(async () => {
      const data = await this.api.post("/api/auth/login/request-otp", { identifier: v.identifier, country_code: v.countryCode ?? "+91" }, { auth: false });
      return codeSentFromJson(data);
    });
  }

  async verifyLoginOtp(v: { identifier: string; code: string; countryCode?: string }) {
    const ok = await this.run(async () => {
      const data = await this.api.post(
        "/api/auth/login/verify-otp",
        { identifier: v.identifier, code: v.code, country_code: v.countryCode ?? "+91", ...this.inviteParam },
        { auth: false },
      );
      await this.applySession(data);
      return true;
    });
    return ok ?? false;
  }

  /** Platform admin sign-in with email + password (no OTP). */
  async adminPasswordLogin(v: { email: string; password: string }) {
    const ok = await this.run(async () => {
      const data = await this.api.post("/api/auth/admin/login", { email: v.email, password: v.password }, { auth: false });
      await this.applySession(data);
      return true;
    });
    return ok ?? false;
  }

  private async applySession(data: Json) {
    const user = data.user;
    this.session.save({ token: data.access_token, name: user.name, email: user.email, phone: user.phone });
    this.account = accountFromJson(user);
    this.setMemberships(data.memberships);
    // The API joins the invited organisation (or creates the user's own) as
    // part of verification, so the invite is consumed here.
    const invite = data.invite as string | undefined;
    if (this.session.pendingInviteToken != null) {
      this.inviteNotice =
        invite === "accepted" ? `You joined ${this.memberships.length ? this.memberships[0].orgName : "the team"}.` : (invite ?? null);
      this.session.setPendingInvite(null);
    }
    this.syncActiveOrg();
  }

  private get inviteParam(): Record<string, string> {
    return this.session.pendingInviteToken == null ? {} : { invite_token: this.session.pendingInviteToken };
  }

  /** Safety net for accounts that somehow have no organisation. */
  async ensureOrganization() {
    if (!this.isSignedIn || this.memberships.length > 0 || this.busy) return;
    const name = (this.session.name?.trim().length ?? 0) >= 2 ? this.session.name!.trim() : "My properties";
    await this.createOrganization(name);
  }

  // ── Profile & organisations ──
  async loadProfile() {
    try {
      const data = await this.api.get("/api/auth/me");
      if (this.area === "host" && data.is_platform_admin) {
        // An admin session left over from before admin and host sign-ins were split.
        this.session.clear();
        this.notify();
        return;
      }
      this.applyUser(data, false);
      this.setMemberships(data.memberships);
      await this.acceptPendingInvite();
      this.syncActiveOrg();
    } catch (e) {
      if (e instanceof ApiException && (e.statusCode === 401 || e.statusCode === 404)) {
        this.session.clear();
      }
      // Network failure: keep the stored session and try again later.
    }
    this.notify();
  }

  /** Stores updated user details returned by the API. */
  applyUser(user: Json, notify = true) {
    this.account = accountFromJson(user);
    this.session.save({ token: this.session.token!, name: this.account.name, email: this.account.email, phone: this.account.phone });
    if (notify) this.notify();
  }

  async createOrganization(name: string) {
    const ok = await this.run(async () => {
      const org = await this.api.post("/api/orgs", { name });
      this.session.setActiveOrg(org.id as number);
      await this.loadProfile();
      return true;
    });
    return ok ?? false;
  }

  rememberInvite(token: string) {
    this.session.setPendingInvite(token);
  }

  private async acceptPendingInvite() {
    const token = this.session.pendingInviteToken;
    if (token == null || !this.session.isSignedIn) return;
    try {
      const data = await this.api.post("/api/invites/accept", { token });
      this.setMemberships(data.memberships);
      const joined = this.memberships.length ? this.memberships[this.memberships.length - 1].orgId : null;
      if (joined != null) this.session.setActiveOrg(joined);
      this.inviteNotice = `You joined ${this.memberships.length ? this.memberships[this.memberships.length - 1].orgName : "the organisation"}.`;
    } catch (e) {
      if (e instanceof ApiException) this.inviteNotice = e.message;
    } finally {
      this.session.setPendingInvite(null);
    }
  }

  private setMemberships(raw: Json) {
    this.memberships = ((raw as Json[]) ?? []).map((m) => Membership.fromJson(m));
  }

  private syncActiveOrg() {
    const active = this.activeMembership;
    if ((active?.orgId ?? null) !== this.session.activeOrgId) this.session.setActiveOrg(active?.orgId ?? null);
  }

  logout() {
    void this.api.logout();
    this.session.clear();
    this.memberships = [];
    this.account = emptyAccount;
    this.notify();
  }

  clearError() {
    this.error = null;
    this.suggestedAction = null;
    this.notify();
  }

  private async run<T>(action: () => Promise<T>): Promise<T | null> {
    this.busy = true;
    this.error = null;
    this.suggestedAction = null;
    this.notify();
    try {
      return await action();
    } catch (e) {
      if (e instanceof ApiException) {
        this.error = e.message;
        this.suggestedAction = (e.body?.action as string) ?? null;
        return null;
      }
      throw e;
    } finally {
      this.busy = false;
      this.notify();
    }
  }
}
