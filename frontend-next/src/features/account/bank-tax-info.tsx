"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Loading, SelectField, SwitchTile, TextField, useWidth } from "@/components/ui";
import { ApiException, Json } from "@/lib/api";
import { filters, requiredName } from "@/lib/inputRules";

/**
 * Account settings → Bank Account and Tax Info: where this organisation gets
 * paid (bank transfer + UPI) and its tax details.
 */
export function BankTaxInfoSection() {
  const app = useApp();
  const wide = useWidth() >= 900;
  const [d, setD] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [v, setV] = useState({ bank: "", beneficiary: "", account: "", confirm: "", ifsc: "", gstin: "", gstName: "", pan: "", upi: "" });
  const [type, setType] = useState("savings");
  const [share, setShare] = useState(true);

  const load = useCallback(async () => {
    try {
      const x = await app.api.get("/api/settings/payout");
      setD(x);
      setError(null);
      setV({ bank: `${x.bank_name ?? ""}`, beneficiary: `${x.beneficiary_name ?? ""}`, ifsc: `${x.ifsc ?? ""}`, gstin: `${x.gstin ?? ""}`, gstName: `${x.gst_business_name ?? ""}`, upi: `${x.upi_id ?? ""}`, account: "", confirm: "", pan: "" });
      setType(x.account_type ?? "savings");
      setShare(x.share_with_guests !== false);
    } catch (e) {
      if (e instanceof ApiException) setError(e.message);
    }
  }, [app.api]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div style={{ color: "var(--danger)" }}>{error}</div>;
  if (d == null) return <Loading />;
  const canEdit = d.can_edit === true;
  const hasAccount = d.account_number_masked != null;
  const hasPan = d.pan_masked != null;
  const types: Record<string, string> = d.account_types ?? { savings: "Savings", current: "Current" };
  const ro = !canEdit;
  const t = (k: keyof typeof v) => v[k].trim();
  const errs: Record<string, string | null> = {
    bank: t("bank").length < 2 ? "Enter the bank name" : null,
    beneficiary: requiredName(v.beneficiary, "the beneficiary name"),
    account: !t("account") ? (hasAccount ? null : "Enter the account number") : /^\d{9,18}$/.test(t("account")) ? null : "Account number should be 9 to 18 digits",
    confirm: !t("account") || t("confirm") === t("account") ? null : "Account numbers don't match",
    ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/.test(t("ifsc")) ? null : "Enter a valid 11-character IFSC code",
    gstin: !t("gstin") || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(t("gstin")) ? null : "Enter a valid GST number",
    pan: !t("pan") ? (hasPan ? null : "Enter the PAN number") : /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(t("pan")) ? null : "Enter a valid PAN (5 letters, 4 digits, 1 letter)",
    upi: !t("upi") || /^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9]{1,}$/.test(t("upi")) ? null : "Enter a valid UPI ID (name@bank)",
  };
  // Validates as you type (autovalidateMode.onUserInteraction) and on save.
  const e = (k: string) => (submitted || v[k as keyof typeof v] !== "" ? errs[k] : null);
  const set = (k: keyof typeof v) => (x: string) => setV((s) => ({ ...s, [k]: x }));
  const label = (l: string, req = false) => (req ? `${l} *` : l);

  const save = async () => {
    setSubmitted(true);
    if (Object.values(errs).some(Boolean)) return;
    setSaving(true);
    try {
      const x = await app.api.put("/api/settings/payout", {
        bank_name: t("bank"),
        beneficiary_name: t("beneficiary"),
        ...(t("account") ? { account_number: t("account"), confirm_account_number: t("confirm") } : {}),
        ifsc: t("ifsc"),
        account_type: type,
        gstin: t("gstin"),
        gst_business_name: t("gstName"),
        ...(t("pan") ? { pan: t("pan") } : {}),
        upi_id: t("upi"),
        share_with_guests: share,
      });
      app.snack("Bank account and tax info saved");
      setD(x);
      setSubmitted(false);
      load();
    } catch (err) {
      if (err instanceof ApiException) app.snack(err.message);
    } finally {
      setSaving(false);
    }
  };

  const pair = (a: React.ReactNode, b: React.ReactNode) =>
    wide ? (
      <div className="row" style={{ gap: 20, alignItems: "flex-start" }}>
        <div className="grow">{a}</div>
        <div className="grow">{b}</div>
      </div>
    ) : (
      <div className="col" style={{ gap: 16 }}>
        {a}
        {b}
      </div>
    );
  return (
    <div className="col" style={{ gap: 16 }}>
      <div>
        <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.035em", fontSize: 26, fontWeight: 600 }}>Bank Account And Tax Info</div>
        <div className="muted" style={{ marginTop: 6 }}>
          Where you receive money from guests. Used when you record UPI or bank-transfer payments, and shown to guests to pay you directly when online payments are off.
        </div>
        {ro ? <div style={{ color: "var(--warning-ink)", paddingTop: 8 }}>Only an owner or manager can change these details.</div> : null}
      </div>
      <div style={{ height: 8 }} />
      {pair(
        <TextField fill="var(--mist)" borderless id="payout-bank" label={label("Bank Name", true)} placeholder="e.g. HDFC Bank" value={v.bank} onChange={set("bank")} readOnly={ro} filter={(n) => n.replace(/[^A-Za-z .&'-]/g, "").slice(0, 80)} error={e("bank")} />,
        <TextField fill="var(--mist)" borderless id="payout-beneficiary" label={label("Beneficiary Name", true)} placeholder="As on the bank account" value={v.beneficiary} onChange={set("beneficiary")} readOnly={ro} filter={filters.name} error={e("beneficiary")} />,
      )}
      {pair(
        <TextField fill="var(--mist)" borderless
          id="payout-account"
          label={label("Account number", !hasAccount)}
          value={v.account}
          onChange={set("account")}
          readOnly={ro}
          inputMode="numeric"
          filter={(n) => n.replace(/\D/g, "").slice(0, 18)}
          helper={hasAccount ? `Saved (${d.account_number_masked}). Leave empty to keep it.` : undefined}
          error={e("account")}
        />,
        <TextField fill="var(--mist)" borderless id="payout-confirm" label={label("Confirm account number", !hasAccount)} value={v.confirm} onChange={set("confirm")} readOnly={ro} inputMode="numeric" filter={(n) => n.replace(/\D/g, "").slice(0, 18)} error={e("confirm")} />,
      )}
      {pair(
        <TextField fill="var(--mist)" borderless id="payout-ifsc" label={label("IFSC code", true)} placeholder="e.g. HDFC0001234" value={v.ifsc} onChange={set("ifsc")} readOnly={ro} filter={filters.code(11)} error={e("ifsc")} />,
        <SelectField fill="var(--mist)" borderless label={label("Account type", true)} value={types[type] ? type : Object.keys(types)[0]} options={Object.entries(types).map(([k, l]) => ({ value: k, label: l }))} onChange={setType} disabled={ro} />,
      )}
      {pair(
        <TextField fill="var(--mist)" borderless id="payout-gstin" label="GST Number (Optional)" placeholder="15 characters" value={v.gstin} onChange={set("gstin")} readOnly={ro} filter={filters.code(15)} error={e("gstin")} />,
        <TextField fill="var(--mist)" borderless id="payout-gst-name" label="GST Business Name (Optional)" value={v.gstName} onChange={set("gstName")} readOnly={ro} filter={filters.max(120)} />,
      )}
      {pair(
        <TextField fill="var(--mist)" borderless
          id="payout-pan"
          label={label("PAN Number", !hasPan)}
          placeholder="e.g. ABCDE1234F"
          value={v.pan}
          onChange={set("pan")}
          readOnly={ro}
          filter={filters.code(10)}
          helper={hasPan ? `Saved (${d.pan_masked}). Leave empty to keep it.` : undefined}
          error={e("pan")}
        />,
        <TextField fill="var(--mist)" borderless id="payout-upi" label="UPI Id" placeholder="e.g. name@okhdfcbank" value={v.upi} onChange={set("upi")} readOnly={ro} filter={(n) => n.replace(/[^A-Za-z0-9._@-]/g, "").slice(0, 80)} error={e("upi")} />,
      )}
      <SwitchTile title="Show my UPI and bank details to guests" subtitle="When online payments are off, guests see these after sending a booking request so they can pay you directly." checked={share} onChange={setShare} disabled={ro} />
      {canEdit ? (
        <div>
          <Button id="payout-save" disabled={saving} onClick={save} style={{ minWidth: 160, minHeight: 50 }}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
