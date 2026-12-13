import crypto from "node:crypto";

import express from "express";

import { addDays, nowIso, todayStr } from "../bookings/core.js";
import { PLANS, TRIAL_DAYS, channexCostSummary, computeStatus, entitlement, loadPricing, savePricing, subscriptionDoc } from "../billing/subscription.js";
import { config } from "../config.js";
import { publicUser } from "../security.js";
import { normalizeEmail, normalizePhone } from "../tokens.js";

/**
 * Platform admin (Bleiben staff), separate from org roles. Who is an admin:
 * emails in PLATFORM_ADMIN_EMAILS (comma-separated) or users with
 * `is_platform_admin: true`. Admins sign in with the normal OTP login.
 */
export function isPlatformAdmin(user) {
  if (!user) return false;
  if (user.is_platform_admin === true) return true;
  const list = String(process.env.PLATFORM_ADMIN_EMAILS ?? config.platformAdminEmails ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return Boolean(user.email) && list.includes(String(user.email).toLowerCase());
}

/** "scrypt:<salt hex>:<hash hex>" stored in ADMIN_PASSWORD_HASH. */
export function hashAdminPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return `scrypt:${salt}:${crypto.scryptSync(String(password), salt, 32).toString("hex")}`;
}

export function adminPasswordMatches(password, stored) {
  const [kind, salt, hash] = String(stored ?? "").split(":");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const a = crypto.scryptSync(String(password ?? ""), salt, 32);
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

class AdminError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const handle = (fn) => async (req, res, next) => {
  try {
    return await fn(req, res);
  } catch (err) {
    if (err instanceof AdminError || (err.status && err.status < 500)) return res.status(err.status).json({ detail: err.message });
    return next(err);
  }
};

const isoDay = (v, label) => {
  if (v == null || v === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new AdminError(400, `${label} must be a date (YYYY-MM-DD)`);
  return String(v);
};

/** Admin view of a user: everything except secrets. */
function adminUser(u) {
  return {
    ...publicUser(u),
    is_platform_admin: isPlatformAdmin(u),
    disabled: Boolean(u.disabled_at),
    disabled_at: u.disabled_at ?? null,
    updated_at: u.updated_at ?? null,
    metadata: u.metadata ?? {},
  };
}

async function subscriptionSummary(db, orgId) {
  const sub = await subscriptionDoc(db, orgId);
  const ent = await entitlement(db, orgId);
  return {
    plan: sub.plan,
    plan_name: sub.plan ? PLANS[sub.plan]?.name ?? sub.plan : ent.status === "trialing" ? "Free trial" : "Not subscribed",
    interval: sub.interval,
    units: sub.units,
    channel_units: sub.channel_units ?? null,
    channel_hotels: sub.channel_hotels ?? null,
    status: ent.status,
    status_ends: ent.status_ends,
    trial_ends_at: sub.trial_ends_at,
    current_period_end: sub.current_period_end,
    cancel_at_period_end: Boolean(sub.cancel_at_period_end),
    usage: ent.usage,
    limits: ent.limits,
    history: [...(sub.history ?? [])].reverse().slice(0, 30),
  };
}

async function ownerOf(db, org) {
  const m = (await db.findDocs("memberships", { org_id: org.id, role: "owner" }))[0];
  const id = m?.user_id ?? org.created_by;
  return id ? await db.findUserById(id) : null;
}

export function adminRouter(db) {
  const router = express.Router();

  router.use((req, res, next) => {
    if (!isPlatformAdmin(req.user)) return res.status(403).json({ detail: "Admins only" });
    return next();
  });

  router.get("/me", (req, res) => res.json({ admin: true, user: adminUser(req.user) }));

  router.get("/stats", handle(async (_req, res) => {
    const orgs = await db.findDocs("organizations", {});
    const users = await db.findDocs("users", {});
    const counts = { trialing: 0, active: 0, cancelling: 0, grace: 0, expired: 0 };
    for (const o of orgs) {
      const s = computeStatus(await subscriptionDoc(db, o.id));
      counts[s.status] = (counts[s.status] ?? 0) + 1;
    }
    return res.json({ hosts: orgs.length, users: users.length, subscriptions: counts });
  }));

  // ── Hosts (organisations) ────────────────────────────────────────────────
  router.get("/hosts", handle(async (req, res) => {
    const q = String(req.query.q ?? "").trim().toLowerCase();
    const orgs = (await db.findDocs("organizations", {})).sort((a, b) => b.id - a.id);
    const out = [];
    for (const o of orgs) {
      const owner = await ownerOf(db, o);
      if (o.deleted_at || isPlatformAdmin(owner)) continue;
      if (q &&![o.name, owner?.name, owner?.email, owner?.phone].some((v) => String(v ?? "").toLowerCase().includes(q))) continue;
      const sub = await subscriptionDoc(db, o.id);
      const s = computeStatus(sub);
      out.push({
        id: o.id,
        name: o.name,
        created_at: o.created_at,
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email, phone: owner.phone } : null,
        plan: sub.plan,
        plan_name: sub.plan ? PLANS[sub.plan]?.name ?? sub.plan : s.status === "trialing" ? "Free trial" : "Not subscribed",
        interval: sub.interval,
        units: sub.units,
        status: s.status,
        status_ends: s.ends,
      });
      if (out.length >= 500) break;
    }
    return res.json({ items: out });
  }));

  router.get("/hosts/:orgId", handle(async (req, res) => {
    const org = await db.findDoc("organizations", { id: Number(req.params.orgId) });
    if (!org) throw new AdminError(404, "Host not found");
    const members = [];
    for (const m of await db.findDocs("memberships", { org_id: org.id })) {
      const u = await db.findUserById(m.user_id);
      if (u) members.push({ membership_id: m.id, role: m.role, status: m.status, user: adminUser(u) });
    }
    const properties = (await db.findDocs("properties", { org_id: org.id }))
      .filter((p) => p.status !== "deleted")
      .map((p) => ({ id: p.id, title: p.title, status: p.status, on_channels: Boolean(p.channex_property_id) }));
    return res.json({ org: { id: org.id, name: org.name, created_at: org.created_at, owner_user_id: (await ownerOf(db, org))?.id ?? null }, members, properties, subscription: await subscriptionSummary(db, org.id), plans: Object.values(PLANS).map((p) => ({ id: p.id, name: p.name, legacy: Boolean(p.legacy) })), trial_days: TRIAL_DAYS });
  }));

  // Control a host's subscription: change plan/units, extend trial or period, cancel/resume, end now.
  router.patch("/hosts/:orgId/subscription", handle(async (req, res) => {
    const org = await db.findDoc("organizations", { id: Number(req.params.orgId) });
    if (!org) throw new AdminError(404, "Host not found");
    const sub = await subscriptionDoc(db, org.id);
    const b = req.body ?? {};
    const patch = {};
    const notes = [];
    if ("plan" in b) {
      if (b.plan !== null && !PLANS[b.plan]) throw new AdminError(400, "Unknown plan");
      patch.plan = b.plan;
      patch.status = b.plan ? "active" : "trialing";
      notes.push(b.plan ? `plan ${PLANS[b.plan].name}` : "back to trial");
    }
    if ("interval" in b) {
      if (!["month", "year"].includes(b.interval)) throw new AdminError(400, "Interval must be month or year");
      patch.interval = b.interval;
      notes.push(`billed ${b.interval}ly`);
    }
    for (const [k, label] of [["units", "units"], ["channel_units", "channel units"], ["channel_hotels", "channel hotels"]]) {
      if (k in b) {
        const n = Number(b[k]);
        if (!Number.isInteger(n) || n < 0 || n > 10000) throw new AdminError(400, `${label} must be a whole number 0–10000`);
        patch[k] = n;
        notes.push(`${n} ${label}`);
      }
    }
    if ("trial_ends_at" in b) {
      patch.trial_ends_at = isoDay(b.trial_ends_at, "Trial end") ?? todayStr();
      notes.push(`trial ends ${patch.trial_ends_at}`);
    }
    if ("current_period_end" in b) {
      const end = isoDay(b.current_period_end, "Period end");
      patch.current_period_end = end;
      if (end && !sub.current_period_start) patch.current_period_start = todayStr();
      notes.push(`period ends ${end}`);
    }
    if ("extend_days" in b) {
      const n = Number(b.extend_days);
      if (!Number.isInteger(n) || n < 1 || n > 3650) throw new AdminError(400, "Extend by 1–3650 days");
      const plan = patch.plan !== undefined ? patch.plan : sub.plan;
      if (plan) {
        const base = sub.current_period_end && sub.current_period_end > todayStr() ? sub.current_period_end : todayStr();
        patch.current_period_end = addDays(base, n);
        if (!sub.current_period_start) patch.current_period_start = todayStr();
      } else {
        const base = sub.trial_ends_at > todayStr() ? sub.trial_ends_at : todayStr();
        patch.trial_ends_at = addDays(base, n);
      }
      notes.push(`extended ${n} day(s)`);
    }
    if ("cancel_at_period_end" in b) {
      patch.cancel_at_period_end = Boolean(b.cancel_at_period_end);
      notes.push(patch.cancel_at_period_end ? "set to cancel" : "cancellation undone");
    }
    if (b.reset_trial === true) {
      // Start over: no plan, a fresh free trial from today, reminders sent again.
      const days = b.trial_days === undefined ? TRIAL_DAYS : Number(b.trial_days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new AdminError(400, "Trial length must be 1–3650 days");
      Object.assign(patch, {
        plan: null,
        interval: null,
        units: 0,
        status: "trialing",
        trial_started_at: todayStr(),
        trial_ends_at: addDays(todayStr(), days),
        current_period_start: null,
        current_period_end: null,
        cancel_at_period_end: false,
        reminders: [],
      });
      notes.push(`reset to a fresh ${days}-day trial`);
    }
    if (b.end_now === true) {
      const yesterday = addDays(todayStr(), -1);
      if (sub.plan) Object.assign(patch, { current_period_end: yesterday, cancel_at_period_end: true });
      else patch.trial_ends_at = addDays(todayStr(), -30);
      notes.push("ended now");
    }
    if (!notes.length) throw new AdminError(400, "Nothing to change");
    const final = { ...sub, ...patch };
    if (final.plan && !final.interval) patch.interval = "month";
    if (final.plan && !final.current_period_end) {
      patch.current_period_start = todayStr();
      patch.current_period_end = addDays(todayStr(), (patch.interval ?? final.interval) === "year" ? 365 : 30);
    }
    patch.history = [...(sub.history ?? []), { at: nowIso(), action: "admin_changed", detail: `By admin ${req.user.email ?? req.user.id}: ${notes.join(", ")}` }];
    await db.updateDoc("subscriptions", { id: sub.id }, patch);
    return res.json(await subscriptionSummary(db, org.id));
  }));

  // ── Users ────────────────────────────────────────────────────────────────
  // Kinds of users in the product: hosts (workspace owners), team members by
  // role, guests (no workspace). Inactive is a status filter on top.
  const KINDS = { host: "Host (owner)", manager: "Team · Manager", staff: "Team · Staff", read_only: "Team · Read-only", guest: "Guest (no workspace)" };
  async function userKind(u) {
    const roles = (await db.findDocs("memberships", { user_id: u.id, status: "active" })).map((m) => m.role);
    if (roles.includes("owner")) return "host";
    for (const r of ["manager", "staff", "read_only"]) if (roles.includes(r)) return r;
    return "guest";
  }
  // The superadmin is never listed, opened or edited from the panel.
  async function targetUser(req) {
    const u = await db.findUserById(Number(req.params.userId));
    if (!u || isPlatformAdmin(u)) throw new AdminError(404, "User not found");
    return u;
  }

  router.get("/user-kinds", (_req, res) => res.json({ kinds: Object.entries(KINDS).map(([value, label]) => ({ value, label })) }));

  router.get("/users", handle(async (req, res) => {
    const q = String(req.query.q ?? "").trim().toLowerCase();
    const kind = String(req.query.kind ?? "");
    const status = String(req.query.status ?? "");
    const users = (await db.findDocs("users", {}))
      .filter((u) => !isPlatformAdmin(u) && !u.deleted_at)
      .filter((u) => !q || [u.name, u.email, u.phone].some((v) => String(v ?? "").toLowerCase().includes(q)))
      .filter((u) => (status === "inactive" ? Boolean(u.disabled_at) : status === "active" ? !u.disabled_at : true))
      .sort((a, b) => b.id - a.id);
    const items = [];
    for (const u of users) {
      const k = await userKind(u);
      if (kind && k !== kind) continue;
      const ms = await db.findDocs("memberships", { user_id: u.id, status: "active" });
      items.push({ ...adminUser(u), orgs: ms.length, kind: k, kind_label: KINDS[k] });
      if (items.length >= 500) break;
    }
    return res.json({ items, kinds: Object.entries(KINDS).map(([value, label]) => ({ value, label })) });
  }));

  // Delete a user: removes the account, its sessions and memberships. Workspaces
  // they alone owned are closed (properties hidden, subscription ended).
  router.delete("/users/:userId", handle(async (req, res) => {
    const u = await targetUser(req);
    const owned = (await db.findDocs("memberships", { user_id: u.id, role: "owner" })).map((m) => m.org_id);
    const closed = [];
    for (const orgId of owned) {
      const otherOwners = (await db.findDocs("memberships", { org_id: orgId, role: "owner", status: "active" })).filter((m) => m.user_id !== u.id);
      if (otherOwners.length) continue;
      await db.updateDoc("organizations", { id: orgId }, { deleted_at: nowIso() });
      for (const p of await db.findDocs("properties", { org_id: orgId })) {
        if (p.status !== "deleted") await db.updateDoc("properties", { id: p.id }, { status: "deleted", deleted_at: nowIso() });
      }
      closed.push(orgId);
    }
    await db.deleteDocs("sessions", { user_id: u.id });
    await db.deleteDocs("memberships", { user_id: u.id });
    await db.deleteDocs("users", { id: u.id });
    await db.insertDoc("admin_audit", { at: nowIso(), admin_id: req.user.id, action: "user_deleted", user_id: u.id, email: u.email ?? null, closed_orgs: closed });
    return res.json({ deleted: true, closed_workspaces: closed.length });
  }));

  // Remove history: the user's activity log and past sign-ins (devices signed out).
  router.post("/users/:userId/clear-history", handle(async (req, res) => {
    const u = await targetUser(req);
    const activity = await db.deleteDocs("audit_logs", { user_id: u.id });
    const past = (await db.findDocs("sessions", { user_id: u.id })).filter((s) => s.revoked_at);
    for (const s of past) await db.deleteDocs("sessions", { id: s.id });
    return res.json({ removed: activity + past.length });
  }));

  router.get("/users/:userId", handle(async (req, res) => {
    const u = await targetUser(req);
    const memberships = [];
    for (const m of await db.findDocs("memberships", { user_id: u.id })) {
      const org = await db.findDoc("organizations", { id: m.org_id });
      memberships.push({ org_id: m.org_id, org_name: org?.name ?? "", role: m.role, status: m.status });
    }
    const sessions = (await db.findDocs("sessions", { user_id: u.id })).filter((s) => !s.revoked_at);
    const properties = [];
    for (const m of memberships.filter((x) => x.status === "active")) {
      for (const p of await db.findDocs("properties", { org_id: m.org_id })) {
        if (p.status === "deleted") continue;
        properties.push({ id: p.id, title: p.title, status: p.status, org_name: m.org_name, city: p.address?.city ?? null, on_channels: Boolean(p.channex_property_id) });
      }
    }
    return res.json({
      user: adminUser(u),
      kind: await userKind(u),
      properties,
      history_count: (await db.findDocs("audit_logs", { user_id: u.id })).length + (await db.findDocs("sessions", { user_id: u.id })).filter((s) => s.revoked_at).length,
      memberships,
      sessions: sessions.map((s) => ({ id: s.id, created_at: s.created_at, last_seen_at: s.last_seen_at, user_agent: s.user_agent ?? null, ip: s.ip ?? null })),
    });
  }));

  // Edit a user's details. Login is OTP-only (no passwords); email/phone are the sign-in identifiers.
  router.patch("/users/:userId", handle(async (req, res) => {
    const u = await targetUser(req);
    const b = req.body ?? {};
    const patch = {};
    if ("name" in b) {
      const name = String(b.name ?? "").trim();
      if (!name || name.length > 120) throw new AdminError(400, "Enter a name (up to 120 characters)");
      patch.name = name;
    }
    if ("email" in b) {
      if (b.email === null || b.email === "") {
        if (!u.phone && !("phone" in b && b.phone)) throw new AdminError(400, "A user needs an email or a phone number to sign in");
        patch.email = null;
        patch.email_verified = false;
      } else {
        const email = normalizeEmail(b.email);
        if (!email) throw new AdminError(400, "Enter a valid email");
        const other = await db.findUserByEmail(email);
        if (other && other.id !== u.id) throw new AdminError(409, "This email is already linked to another account");
        if (email !== u.email) Object.assign(patch, { email, email_verified: Boolean(b.email_verified ?? true) });
      }
    }
    if ("phone" in b) {
      if (b.phone === null || b.phone === "") {
        if (!(patch.email ?? u.email)) throw new AdminError(400, "A user needs an email or a phone number to sign in");
        Object.assign(patch, { phone: null, phone_verified: false });
      } else {
        const phone = normalizePhone(b.phone, b.country_code ?? "+91");
        if (!phone) throw new AdminError(400, "Enter a valid phone number (10–15 digits)");
        const other = await db.findDoc("users", { phone });
        if (other && other.id !== u.id) throw new AdminError(409, "This phone number is already linked to another account");
        if (phone !== u.phone) Object.assign(patch, { phone, phone_verified: Boolean(b.phone_verified ?? true) });
      }
    }
    if ("profile" in b) {
      if (typeof b.profile !== "object" || b.profile === null || Array.isArray(b.profile)) throw new AdminError(400, "Profile must be an object");
      patch.profile = { ...(u.profile ?? {}), ...b.profile };
    }
    if ("metadata" in b) {
      if (typeof b.metadata !== "object" || b.metadata === null || Array.isArray(b.metadata)) throw new AdminError(400, "Metadata must be an object");
      if (JSON.stringify(b.metadata).length > 10000) throw new AdminError(400, "Metadata is too large");
      patch.metadata = b.metadata;
    }
    if ("disabled" in b) {
      if (u.id === req.user.id && b.disabled) throw new AdminError(400, "You can't disable your own account");
      patch.disabled_at = b.disabled ? nowIso() : null;
      if (b.disabled) {
        for (const s of await db.findDocs("sessions", { user_id: u.id })) {
          if (!s.revoked_at) await db.updateDoc("sessions", { id: s.id }, { revoked_at: nowIso() });
        }
      }
    }
    if (!Object.keys(patch).length) throw new AdminError(400, "Nothing to change");
    patch.updated_at = nowIso();
    await db.updateDoc("users", { id: u.id }, patch);
    await db.insertDoc("admin_audit", { at: nowIso(), admin_id: req.user.id, action: "user_updated", user_id: u.id, fields: Object.keys(patch) });
    return res.json({ user: adminUser(await db.findUserById(u.id)) });
  }));

  // Sign the user out everywhere.
  router.post("/users/:userId/sign-out", handle(async (req, res) => {
    const u = await targetUser(req);
    let n = 0;
    for (const s of await db.findDocs("sessions", { user_id: u.id })) {
      if (!s.revoked_at) {
        await db.updateDoc("sessions", { id: s.id }, { revoked_at: nowIso() });
        n += 1;
      }
    }
    return res.json({ signed_out: n });
  }));

  // ── Pricing: one monthly plan + yearly discount ──────────────────────────
  // Channel pricing has two controls, one per Channex billing track:
  // hotel track per property, vacation-rental track per unit.
  router.get("/pricing", handle(async (_req, res) => res.json({ ...(await loadPricing(db)), channex_cost: await channexCostSummary(db) })));
  router.put("/pricing", handle(async (req, res) => {
    const saved = await savePricing(db, req.body ?? {}, req.user.id);
    return res.json({ ...saved, channex_cost: await channexCostSummary(db) });
  }));

  return router;
}
