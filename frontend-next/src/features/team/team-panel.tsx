"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp, useAuth } from "@/components/app-provider";
import { Button, Loading, PopupMenu, TextField } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { ORG_ROLES, OrgRoleValue, roleLabel } from "@/lib/auth";
import { memberDisplayName, TeamMember, teamMemberFromJson } from "../properties/model";

/**
 * Members and pending invites of the active organisation, with role changes
 * and invites for roles that may manage the team (Owner, Manager, Staff,
 * Read-only). Used in Account settings → Team & roles and Settings → Team.
 */
export function TeamPanel() {
  const app = useApp();
  const auth = useAuth();
  const me = auth.activeMembership!;
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canManage = me.can("team.manage");
  const canGrantOwner = me.can("team.assign_owner");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMembers(((await app.api.get(`/api/orgs/${me.orgId}/members`)) as Json[]).map(teamMemberFromJson));
    } catch (e) {
      if (e instanceof ApiException) setError(e.message);
    }
    setLoading(false);
  }, [app.api, me.orgId]);
  useEffect(() => {
    load();
  }, [load]);

  const guard = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      app.snack(done);
      await load();
    } catch (e) {
      if (e instanceof ApiException) app.snack(e.message);
    }
  };

  const assignable: OrgRoleValue[] = [...(canGrantOwner ? (["owner"] as OrgRoleValue[]) : []), "manager", "staff", "read_only"];
  const canTouch = (m: TeamMember) => canManage && (m.role !== "owner" || canGrantOwner);

  const invite = async () => {
    const r = await app.openDialog<[string, OrgRoleValue]>((close) => <InviteDialog roles={assignable} close={close} />, { width: 460 });
    if (!r) return;
    await guard(() => app.api.post(`/api/orgs/${me.orgId}/invites`, { email: r[0], role: r[1] }), `Invite sent to ${r[0]}`);
  };

  if (loading) return <Loading />;
  if (error)
    return (
      <div className="col" style={{ alignItems: "center" }}>
        <div>{error}</div>
        <Button kind="text" onClick={load}>
          Retry
        </Button>
      </div>
    );
  return (
    <div className="col">
      <div className="row">
        <span className="grow" style={{ fontSize: 16, fontWeight: 600 }}>{`Team members (${members.length})`}</span>
        {canManage ? (
          <Button icon="person_add" onClick={invite}>
            Invite member
          </Button>
        ) : null}
      </div>
      <div style={{ color: "var(--muted)", fontSize: 13, marginTop: 4 }}>{canManage ? "Invite managers, staff or read-only members by email and choose what they can do." : "Only owners and managers can invite people or change roles."}</div>
      <div style={{ height: 12 }} />
      {members.map((m) => {
        const pending = m.status === "invited";
        return (
          <div key={m.id} className="card row" style={{ marginBottom: 8, padding: "10px 16px", gap: 16 }}>
            <span className="avatar" style={{ width: 40, height: 40, background: "rgba(43, 55, 238,.1)", color: "var(--forest)" }}>
              {memberDisplayName(m)[0].toUpperCase()}
            </span>
            <div className="grow">
              <div>{memberDisplayName(m)}</div>
              <div className="muted" style={{ fontSize: 13.5 }}>
                {[...(m.email && m.name ? [m.email] : []), ...(pending ? [m.expired ? "Invite expired" : "Invite sent"] : [])].join(" · ")}
              </div>
            </div>
            <span className="chip" style={{ padding: "3px 10px" }}>
              {roleLabel(m.role)}
            </span>
            {canTouch(m) ? (
              <PopupMenu
                title={`Manage ${memberDisplayName(m)}`}
                items={[
                  ...assignable.filter((r) => r !== m.role).map((r) => ({ value: `role:${r}`, label: `Make ${roleLabel(r)}` })),
                  ...(pending ? [{ value: "resend", label: "Resend invite" }] : []),
                  { value: "remove", label: pending ? "Cancel invite" : "Remove from team" },
                ]}
                onSelect={async (v: string) => {
                  if (v.startsWith("role:")) {
                    const role = v.substring(5);
                    await guard(() => app.api.patch(`/api/orgs/${me.orgId}/members/${m.id}`, { role }), `${memberDisplayName(m)} is now ${roleLabel(role)}`);
                  } else if (v === "resend" && m.email != null) {
                    await guard(() => app.api.post(`/api/orgs/${me.orgId}/invites`, { email: m.email, role: m.role }), `Invite re-sent to ${m.email}`);
                  } else if (v === "remove") {
                    await guard(() => app.api.delete(`/api/orgs/${me.orgId}/members/${m.id}`), pending ? "Invite cancelled" : `${memberDisplayName(m)} removed`);
                  }
                }}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function InviteDialog({ roles, close }: { roles: OrgRoleValue[]; close: (v?: [string, OrgRoleValue]) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRoleValue>("staff");
  const [submitted, setSubmitted] = useState(false);
  const err = /^[^@\s]+@[^@\s]+\.[a-zA-Z]{2,}$/.test(email.trim()) ? null : "Enter a valid email";
  return (
    <>
      <div className="dialog-title">Invite to team</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        <TextField label="Email" value={email} onChange={setEmail} type="email" autoFocus error={submitted ? err : null} />
        <div>
          {ORG_ROLES.filter((r) => roles.includes(r.value)).map((r) => (
            <label key={r.value} className="row" style={{ gap: 12, padding: "6px 0", cursor: "pointer", alignItems: "flex-start" }}>
              <input type="radio" className="cb" name="invite-role" checked={role === r.value} onChange={() => setRole(r.value)} style={{ marginTop: 2 }} />
              <span>
                <span style={{ display: "block", fontSize: 14.5 }}>{r.label}</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>{r.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button
          style={{ minWidth: 120 }}
          onClick={() => {
            setSubmitted(true);
            if (!err) close([email.trim(), role]);
          }}
        >
          Send invite
        </Button>
      </div>
    </>
  );
}
