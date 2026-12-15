"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { pickDate, pickDateRange } from "@/components/date-picker";
import { colorAt, DonutChart } from "@/components/donut-chart";
import { Button, Icon, IconButton, Loading, PopupMenu, SelectField, TextField, useWidth } from "@/components/ui";
import { ApiClient, Json } from "@/lib/api";
import type { Membership } from "@/lib/auth";
import { mediaUrl } from "@/lib/config";
import { addDays, DateRange, today, ymd } from "@/lib/dates";
import { downloadText } from "@/lib/download";
import { fileToBase64 } from "@/lib/geo";
import { filters } from "@/lib/inputRules";
import { money, prettyDate } from "../bookings/api";
import { errorText } from "../bookings/dialogs";
import { Segmented } from "../dashboard/dashboard-screen";

type App = ReturnType<typeof useApp>;

interface ExpenseLine {
  index: number;
  category: string;
  amount: number;
  note: string;
  ruleId: number | null;
  skipped: boolean;
}
interface ExpenseEntry {
  id: number;
  date: string;
  propertyId: number;
  propertyTitle: string;
  paymentMode: string;
  paymentModeLabel: string;
  notes: string;
  attachments: string[];
  lines: ExpenseLine[];
  total: number;
  repeatsMonthly: boolean;
  skipped: boolean;
  autoFiled: boolean;
  addedBy: string;
  addedOn: string;
}
const entryFromJson = (j: Json): ExpenseEntry => ({
  id: Number(j.id),
  date: j.date,
  propertyId: Number(j.property.id),
  propertyTitle: j.property.title ?? "",
  paymentMode: j.payment_mode,
  paymentModeLabel: j.payment_mode_label ?? "",
  notes: j.notes ?? "",
  attachments: ((j.attachments as Json[]) ?? []).map((a) => a.url as string),
  lines: (j.lines as Json[]).map((l) => ({ index: l.index ?? 0, category: l.category, amount: Number(l.amount), note: l.note ?? "", ruleId: l.rule_id ?? null, skipped: l.skipped ?? false })),
  total: Number(j.total),
  repeatsMonthly: j.repeats_monthly ?? false,
  skipped: j.skipped ?? false,
  autoFiled: j.auto_filed ?? false,
  addedBy: j.added_by ?? "",
  addedOn: j.added_on ?? "",
});

const qs = (q: Record<string, string>) =>
  Object.entries(q)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");

class ExpensesApi {
  constructor(public api: ApiClient) {}
  meta = () => this.api.get("/api/expenses/meta");
  list = (q: Record<string, string>) => this.api.get(`/api/expenses?${qs(q)}`);
  export = async (q: Record<string, string>) => String(await this.api.get(`/api/expenses/export?${qs(q)}`));
  create = (body: Record<string, Json>) => this.api.post("/api/expenses", body);
  update = (id: number, body: Record<string, Json>) => this.api.patch(`/api/expenses/${id}`, body);
  delete = (id: number) => this.api.delete(`/api/expenses/${id}`);
  upload = async (base64: string, name: string) => (await this.api.post("/api/expenses/attachments", { data: base64, name })).url as string;
  rules = async () => (await this.api.get("/api/expenses/rules")) as Json[];
  rule = (id: number) => this.api.get(`/api/expenses/rules/${id}`);
  ruleAction = (id: number, action: string, body: Record<string, Json> = {}) => this.api.post(`/api/expenses/rules/${id}/${action}`, body);
  updateRule = (id: number, body: Record<string, Json>) => this.api.patch(`/api/expenses/rules/${id}`, body);
  properties = async () => ((await this.api.get("/api/properties")) as Json[]).map((p) => ({ id: Number(p.id), title: p.title ? (p.title as string) : "Untitled property" }));
}

const PERIODS: Record<string, string> = {
  this_month: "This month",
  last_month: "Last month",
  last_3_months: "Last 3 months",
  this_fy: "This financial year",
  last_fy: "Last financial year",
  this_year: "This calendar year",
  all: "All time",
  custom: "Custom range",
};

function rangeOf(period: string, custom: DateRange | null): [string, string] {
  const now = today();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case "this_month":
      return [ymd(new Date(y, m, 1)), ymd(now)];
    case "last_month":
      return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
    case "last_90":
      return [ymd(addDays(now, -89)), ymd(now)];
    case "last_3_months":
      return [ymd(new Date(y, m - 2, 1)), ymd(now)];
    // Indian financial year: 1 April – 31 March.
    case "this_fy":
      return [ymd(new Date(m >= 3 ? y : y - 1, 3, 1)), ymd(now)];
    case "last_fy":
      return [ymd(new Date(m >= 3 ? y - 1 : y - 2, 3, 1)), ymd(new Date(m >= 3 ? y : y - 1, 2, 31))];
    case "this_year":
      return [ymd(new Date(y, 0, 1)), ymd(now)];
    case "custom":
      return custom ? [ymd(custom.start), ymd(custom.end)] : ["", ""];
    default:
      return ["", ""];
  }
}

/**
 * Host Control Center → Expenses: entries with expense lines, filters,
 * running totals, monthly repeats and CSV export.
 */
export function ExpensesScreen({ api, membership, openAddOnStart = false, onAddConsumed }: { api: ApiClient; membership: Membership; openAddOnStart?: boolean; onAddConsumed?: () => void }) {
  const app = useApp();
  const x = useMemo(() => new ExpensesApi(api), [api]);
  const wide = useWidth() >= 900;
  const [search, setSearch] = useState("");
  const [over, setOver] = useState("");
  const [under, setUnder] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [modes, setModes] = useState<Record<string, string>>({});
  const [props, setProps] = useState<{ id: number; title: string }[]>([]);
  const [property, setProperty] = useState("");
  const [category, setCategory] = useState("all");
  const [mode, setMode] = useState("all");
  const [period, setPeriod] = useState("this_month");
  const [custom, setCustom] = useState<DateRange | null>(null);
  const [attachments, setAttachments] = useState("any");
  const [recurring, setRecurring] = useState(false);
  const [sort, setSort] = useState("date_desc");
  const [more, setMore] = useState(false);
  const [data, setData] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [breakdownBy, setBreakdownBy] = useState<"category" | "property">("category");
  const canWrite = membership.can("expenses.write");
  const text = useRef({ search, over, under });
  text.current = { search, over, under };

  const query = useCallback((): Record<string, string> => {
    const [from, to] = rangeOf(period, custom);
    return {
      q: text.current.search.trim(),
      property_id: property,
      category: category === "all" ? "" : category,
      payment_mode: mode === "all" ? "" : mode,
      from,
      to,
      min: text.current.over.trim(),
      max: text.current.under.trim(),
      attachments: attachments === "any" ? "" : attachments,
      recurring: recurring ? "true" : "",
      sort,
    };
  }, [period, custom, property, category, mode, attachments, recurring, sort]);

  const load = useCallback(
    async (p = 1) => {
      setLoading(true);
      setError(null);
      setPage(p);
      try {
        setData(await x.list({ ...query(), page: String(p), page_size: "25" }));
      } catch (e) {
        setError(errorText(e));
      } finally {
        setLoading(false);
      }
    },
    [x, query],
  );
  useEffect(() => {
    load();
  }, [load]);

  const edit = useCallback(
    async (e?: ExpenseEntry, p = props, c = categories, m = modes) => {
      if (p.length === 0) return app.snack("Add a property first, then log its expenses.");
      const saved = await app.openDialog<boolean>((close) => <EntryDialog x={x} entry={e} properties={p} categories={c} modes={m} close={close} />, { width: 648 });
      if (saved) {
        app.snack(e == null ? "Expense added" : "Expense updated");
        load(page);
      }
    },
    [app, x, props, categories, modes, load, page],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const openAdd = openAddOnStart;
    if (openAdd) onAddConsumed?.();
    Promise.all([x.meta(), x.properties()])
      .then(([meta, p]) => {
        const c = (meta.categories as string[]) ?? [];
        const m = (meta.payment_modes as Record<string, string>) ?? {};
        setCategories(c);
        setModes(m);
        setProps(p);
        if (openAdd && canWrite) edit(undefined, p, c, m);
      })
      .catch((e) => setError(errorText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moreCount = [over.trim() !== "", under.trim() !== "", attachments !== "any", recurring].filter(Boolean).length;
  const anyFilter = search.trim() !== "" || property !== "" || category !== "all" || mode !== "all" || period !== "this_month" || moreCount > 0;

  const reset = () => {
    setSearch("");
    setOver("");
    setUnder("");
    text.current = { search: "", over: "", under: "" };
    setProperty("");
    setCategory("all");
    setMode("all");
    setPeriod("this_month");
    setCustom(null);
    setAttachments("any");
    setRecurring(false);
    load();
  };

  const exportCsv = async () => {
    app.snack("Preparing export…");
    try {
      const csv = await x.export(query());
      const ok = downloadText(`bleiben-expenses-${ymd(today())}.csv`, csv);
      app.snack(ok ? "Expenses exported" : "Export is available in the web app");
    } catch (e) {
      app.snack(errorText(e));
    }
  };

  const del = async (e: ExpenseEntry) => {
    const ok = await app.confirm({
      title: "Delete entry?",
      message: e.repeatsMonthly ? `This removes ${prettyDate(e.date, true)} only. The monthly repeat continues — stop it from Repeating expenses.` : `This deletes the whole entry (${money(e.total)}) and its expense lines.`,
      confirm: "Delete entry",
      cancel: "Keep",
      danger: true,
    });
    if (!ok) return;
    try {
      await x.delete(e.id);
      app.snack("Entry deleted");
      load(page);
    } catch (err) {
      app.snack(errorText(err));
    }
  };

  const openRules = async () => {
    await app.openDialog<void>((close) => <RulesDialog x={x} props={props} canWrite={canWrite} close={close} />, { width: 608 });
    load(page);
  };

  const viewImage = (url: string) => app.openDialog<void>((close) => <ImageViewer url={url} close={close} />, { width: "90vw", white: true });

  const d = data;
  const items = ((d?.items as Json[]) ?? []).map(entryFromJson);
  const drop = (label: string, value: string, opts: Record<string, string> | [string, string][], set: (v: string) => void) => {
    const pairs = Array.isArray(opts) ? opts : Object.entries(opts);
    return <SelectField dense label={label} value={pairs.some(([k]) => k === value) ? value : pairs[0]?.[0]} options={pairs.map(([v, l]) => ({ value: v, label: l }))} onChange={set} style={{ width: "100%", minWidth: 0 }} />;
  };

  // Breakdown
  const breakdown = () => {
    const b = d.breakdown;
    const byCat = breakdownBy === "category";
    const rows = ((byCat ? b.by_category : b.by_property) as Json[]).map((r) => ({ label: (byCat ? r.category : r.title) as string, amount: Number(r.amount) }));
    const total = rows.reduce((t, r) => t + r.amount, 0);
    const [from, to] = rangeOf(period, custom);
    const nProps = ((b.by_property as Json[]) ?? []).length;
    const compact = (v: number) => (v >= 100000 ? `₹${(v / 100000).toFixed(2)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(1)}k` : money(v));
    const th: React.CSSProperties = { fontSize: 12.5, color: "var(--muted)", fontWeight: 600 };
    const chart = (
      <div className="col" style={{ alignItems: "center" }}>
        <DonutChart slices={rows.map((r, i) => ({ label: r.label, value: r.amount, color: colorAt(i) }))} centerValue={compact(total)} centerLabel="Total spend" size={170} showLegend={false} />
        <div style={{ height: 10 }} />
        {from ? <div style={{ color: "var(--muted)", fontSize: 13 }}>{`${prettyDate(from)} – ${prettyDate(to, true)}`}</div> : null}
        <div style={{ fontSize: 13, fontWeight: 600 }}>{`${d.total} expense${d.total === 1 ? "" : "s"} · ${nProps} propert${nProps === 1 ? "y" : "ies"}`}</div>
      </div>
    );
    const table = (
      <div className="grow">
        <div className="row">
          <span style={{ flex: 5, ...th }}>{byCat ? "Category" : "Property"}</span>
          <span style={{ flex: 2, textAlign: "right", ...th }}>Share</span>
          <span style={{ flex: 3, textAlign: "right", ...th }}>Amount</span>
        </div>
        <hr className="divider" style={{ margin: "7px 0" }} />
        {rows.map((r, i) => (
          <div key={i} className="row" style={{ padding: "5px 0", gap: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, background: colorAt(i), flexShrink: 0 }} />
            <span className="ellipsis" style={{ flex: 5 }}>
              {r.label}
            </span>
            <span style={{ flex: 2, textAlign: "right" }}>{total <= 0 ? "0%" : `${((r.amount / total) * 100).toFixed(1)}%`}</span>
            <span style={{ flex: 3, textAlign: "right", fontWeight: 600 }}>{money(r.amount)}</span>
          </div>
        ))}
      </div>
    );
    return (
      <div id="expenses-breakdown" style={{ padding: 18, background: "#fff", border: "1px solid var(--border)", borderRadius: "var(--r-card)", marginBottom: 14 }}>
        <div className="row">
          <span className="grow" style={{ fontSize: 16, fontWeight: 700 }}>
            Where money goes
          </span>
          <span id="breakdown-by">
            <Segmented small value={breakdownBy} options={[["category", "Category"], ["property", "Property"]]} onChange={setBreakdownBy} />
          </span>
        </div>
        <div style={{ height: 14 }} />
        {wide ? (
          <div className="row" style={{ alignItems: "flex-start", gap: 24 }}>
            <div style={{ width: 260, flexShrink: 0 }}>{chart}</div>
            {table}
          </div>
        ) : (
          <div className="col" style={{ gap: 16 }}>
            {chart}
            {table}
          </div>
        )}
      </div>
    );
  };

  const badge = (t: string, bg: string, fg: string) => <span key={t} style={{ marginRight: 6, padding: "2px 8px", borderRadius: 20, background: bg, fontSize: 12, fontWeight: 600, color: fg }}>{t}</span>;

  const row = (e: ExpenseEntry) => {
    const open = expanded.has(e.id);
    const cats = [...new Set(e.lines.map((l) => l.category))].join(", ");
    return (
      <div key={e.id} className="card" style={{ marginBottom: 10, padding: "12px 8px 12px 16px" }}>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <span style={{ width: 92, fontWeight: 600, flexShrink: 0 }}>{prettyDate(e.date, true)}</span>
          <div className="grow">
            <div style={{ fontWeight: 600 }}>{cats}</div>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>{`${e.propertyTitle} · ${e.paymentModeLabel}`}</div>
            <div className="wrap" style={{ marginTop: 4, rowGap: 4 }}>
              {e.repeatsMonthly ? badge("Repeats monthly", "var(--sage)", "var(--forest)") : null}
              {e.autoFiled ? badge("Auto-filed", "var(--sage)", "var(--ink-soft)") : null}
              {e.skipped ? badge("Skipped", "var(--warning-soft)", "var(--warning-ink)") : null}
              {e.attachments.length ? badge(`${e.attachments.length} attachment(s)`, "var(--sand)", "var(--ink-soft)") : null}
            </div>
          </div>
          <span style={{ fontWeight: 700, fontSize: 16 }}>{money(e.total)}</span>
          {canWrite ? (
            <PopupMenu
              title="Entry actions"
              items={[
                { value: "edit", label: "Edit entry" },
                { value: "delete", label: "Delete entry" },
              ]}
              onSelect={(v) => (v === "edit" ? edit(e) : del(e))}
            />
          ) : (
            <IconButton icon="more_vert" title="Entry actions" disabled />
          )}
        </div>
        <Button
          kind="text"
          small
          onClick={() =>
            setExpanded((s) => {
              const n = new Set(s);
              if (!n.delete(e.id)) n.add(e.id);
              return n;
            })
          }
        >
          {open ? "Hide expense types" : `Show expense types (${e.lines.length})`}
        </Button>
        {open ? (
          <div style={{ paddingLeft: 92 }}>
            {e.lines.map((l, i) => (
              <div key={i} className="row" style={{ paddingRight: 48, paddingBottom: 4 }}>
                <span className="grow">{`${l.category}${l.note ? ` — ${l.note}` : ""}${l.skipped ? " (skipped)" : ""}`}</span>
                <span>{money(l.skipped ? 0 : l.amount)}</span>
              </div>
            ))}
            {e.notes ? <div className="muted" style={{ paddingBottom: 4 }}>{e.notes}</div> : null}
            {e.attachments.length ? (
              <div className="wrap" style={{ gap: 8, paddingBottom: 6 }}>
                {e.attachments.map((a) => (
                  <button key={a} onClick={() => viewImage(a)} style={{ padding: 0, border: "none", borderRadius: 8, overflow: "hidden", cursor: "pointer", width: 64, height: 64, background: "var(--sage)" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={mediaUrl(a)} alt="" style={{ width: 64, height: 64, objectFit: "cover" }} />
                  </button>
                ))}
              </div>
            ) : null}
            <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{`Added by ${e.addedBy || "—"}${e.addedOn.length >= 10 ? ` · Added on ${prettyDate(e.addedOn.substring(0, 10), true)}` : ""}`}</div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div style={{ padding: `20px ${wide ? 32 : 12}px` }}>
      <div className="row page-head" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="grow">
          <div style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.04em", fontSize: 30, fontWeight: 600 }}>Expenses</div>
          {d ? (
            <div id="expenses-total" className="muted">
              {`${d.total} entr${d.total === 1 ? "y" : "ies"} · ${money(Number(d.sum))}`}
            </div>
          ) : null}
        </div>
        <Button kind="text" icon="event_repeat" onClick={openRules}>
          Repeating expenses
        </Button>
        <IconButton icon="download" title="Export expenses" onClick={exportCsv} />
        {canWrite ? (
          <Button id="add-expense" icon="add" onClick={() => edit()} style={{ width: 160 }}>
            Add expense
          </Button>
        ) : null}
      </div>
      <div className="dash-filters">
      <div className="row" style={{ gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <TextField id="expense-search" value={search} onChange={setSearch} onSubmit={() => load()} placeholder="Search expenses by type, amount or payment method" prefix={<Icon name="search" />} dense style={{ flex: "1 1 280px", minWidth: 0 }} />
        <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <Button kind="outline" icon="tune" small onClick={() => setMore(!more)}>
            {moreCount === 0 ? "More filters" : `More filters, ${moreCount} applied`}
          </Button>
          {anyFilter ? (
            <Button kind="text" small onClick={reset}>
              Clear all
            </Button>
          ) : null}
        </span>
      </div>
      <div className="dash-filter-grid">
        {drop("Property", property, [["", "All properties"], ...props.map((p): [string, string] => [String(p.id), p.title])], setProperty)}
        {drop("Category", category, [["all", "All categories"], ...categories.map((c): [string, string] => [c, c])], setCategory)}
        {drop("Payment mode", mode, { all: "All payment modes", ...modes }, setMode)}
        {drop("Period", period, PERIODS, async (v) => {
          if (v === "custom") {
            const now = new Date();
            const r = await pickDateRange(app, { firstDate: new Date(now.getFullYear() - 5, 0, 1), lastDate: now, initial: custom, help: "Expenses dated" });
            setCustom(r ?? null);
            setPeriod(r ? "custom" : "this_month");
            return;
          }
          setPeriod(v);
        })}
      </div>
      {more ? (
        <>
          <div className="wrap" style={{ gap: 10, marginTop: 12, paddingTop: 12, borderTop: "1px dashed var(--border)" }}>
            <TextField dense label="Over (₹)" value={over} onChange={setOver} filter={filters.amount} inputMode="decimal" onSubmit={() => load()} style={{ width: 150 }} />
            <TextField dense label="Under (₹)" value={under} onChange={setUnder} filter={filters.amount} inputMode="decimal" onSubmit={() => load()} style={{ width: 150 }} />
            <div style={{ width: 200, maxWidth: "100%" }}>{drop("Attachments", attachments, { any: "Any", with: "With attachments", without: "Without attachments" }, setAttachments)}</div>
            <div style={{ width: 200, maxWidth: "100%" }}>{drop("Sort by", sort, { date_desc: "Newest first", date_asc: "Oldest first", amount_desc: "Highest amount", amount_asc: "Lowest amount" }, setSort)}</div>
            <button className={`chip choice${recurring ? " selected" : ""}`} title="Your fixed commitments" onClick={() => setRecurring(!recurring)}>
              {recurring ? <Icon name="check" size={15} /> : null}
              Only monthly recurring
            </button>
            <Button kind="text" onClick={() => load()}>
              Apply
            </Button>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", paddingTop: 4 }}>Amount range matches the entry total, not individual expense lines.</div>
        </>
      ) : null}
      </div>
      <div style={{ height: 14 }} />
      {d != null && items.length && d.breakdown != null ? breakdown() : null}
      {loading ? (
        <div className="progress" style={{ height: 2 }}>
          <div style={{ width: "40%" }} />
        </div>
      ) : null}
      {error ? (
        <div style={{ padding: 20, color: "var(--danger)" }}>{error}</div>
      ) : d != null && items.length === 0 ? (
        <div className="col" style={{ padding: 40, alignItems: "center", textAlign: "center" }}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{d.has_any === true ? "Nothing matches these filters" : "No expenses yet"}</div>
          <div className="muted" style={{ marginTop: 6 }}>
            {d.has_any === true ? "Widen the period or clear a filter." : "Log your first bill, salary or repair and it appears here with running totals."}
          </div>
        </div>
      ) : (
        items.map(row)
      )}
      {d != null && Number(d.total) > 25 ? (
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <IconButton icon="chevron_left" title="Previous page" disabled={page <= 1} onClick={() => load(page - 1)} />
          <span>{`Page ${page}`}</span>
          <IconButton icon="chevron_right" title="Next page" disabled={page * 25 >= Number(d.total)} onClick={() => load(page + 1)} />
        </div>
      ) : null}
    </div>
  );
}

/** Attachment viewer with zoom and rotate. */
function ImageViewer({ url, close }: { url: string; close: () => void }) {
  const [turns, setTurns] = useState(0);
  const [zoom, setZoom] = useState(1);
  return (
    <div className="col">
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <IconButton icon="zoom_in" title="Zoom in" onClick={() => setZoom((z) => Math.min(5, z * 1.25))} />
        <IconButton icon="zoom_out" title="Zoom out" onClick={() => setZoom((z) => Math.max(1, z / 1.25))} />
        <IconButton icon="rotate_right" title="Rotate" onClick={() => setTurns((t) => (t + 1) % 4)} />
        <IconButton icon="close" title="Close" onClick={close} />
      </div>
      <div className="center" style={{ overflow: "auto", maxHeight: "80vh" }} onWheel={(e) => setZoom((z) => Math.min(5, Math.max(1, z * (e.deltaY < 0 ? 1.1 : 0.9))))}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mediaUrl(url)} alt="" style={{ maxWidth: "100%", transform: `rotate(${turns * 90}deg) scale(${zoom})`, transition: "transform .15s" }} />
      </div>
    </div>
  );
}

interface LineDraft {
  key: number;
  index: number | null;
  category: string | null;
  amount: string;
  note: string;
  ruleId: number | null;
  repeat: boolean;
}

function EntryDialog({ x, entry, properties, categories, modes, close }: { x: ExpensesApi; entry?: ExpenseEntry; properties: { id: number; title: string }[]; categories: string[]; modes: Record<string, string>; close: (v?: boolean) => void }) {
  const app = useApp();
  const isNew = entry == null;
  const seq = useRef(0);
  const [date, setDate] = useState<Date>(() => (entry ? new Date(`${entry.date}T00:00:00`) : new Date()));
  const [property, setProperty] = useState(entry?.propertyId ?? properties[0].id);
  const [mode, setMode] = useState(entry?.paymentMode ?? "cash");
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const [lines, setLines] = useState<LineDraft[]>(() =>
    entry == null ? [{ key: seq.current++, index: null, category: null, amount: "", note: "", ruleId: null, repeat: false }] : entry.lines.map((l) => ({ key: seq.current++, index: l.index, category: l.category, amount: l.amount.toFixed(0), note: l.note, ruleId: l.ruleId, repeat: false })),
  );
  const [attachments, setAttachments] = useState<{ url: string; name?: string }[]>(() => (entry?.attachments ?? []).map((url) => ({ url })));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const total = lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const setLine = (key: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const attach = async (f: File | undefined) => {
    if (!f) return;
    try {
      const url = await x.upload(await fileToBase64(f), f.name);
      setAttachments((a) => [...a, { url, name: f.name }]);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const save = async () => {
    for (const l of lines) if (l.category == null || isNaN(parseFloat(l.amount.trim()))) return setError("Each line needs a category and an amount");
    setSaving(true);
    setError(null);
    const body = {
      property_id: property,
      date: ymd(date),
      payment_mode: mode,
      notes: notes.trim(),
      attachments,
      lines: lines.map((l) => ({ ...(l.index != null ? { index: l.index } : {}), category: l.category, amount: parseFloat(l.amount.trim()), note: l.note.trim(), ...(isNew && l.repeat ? { repeat_monthly: true } : {}) })),
    };
    try {
      if (isNew) await x.create(body);
      else await x.update(entry!.id, body);
      close(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="dialog-title">{isNew ? "Add expense" : "Edit entry"}</div>
      <div className="dialog-body col" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12 }}>
          <Button
            kind="outline"
            icon="event"
            style={{ flex: 1, minHeight: 44 }}
            onClick={async () => {
              const now = new Date();
              const dd = await pickDate(app, { initial: date, firstDate: new Date(now.getFullYear() - 5, 0, 1), lastDate: now, help: "Expense date" });
              if (dd) setDate(dd);
            }}
          >
            {`Expense date: ${prettyDate(ymd(date), true)}`}
          </Button>
          <SelectField dense label="Payment mode" value={mode} options={Object.entries(modes).map(([v, l]) => ({ value: v, label: l }))} onChange={setMode} style={{ flex: 1 }} />
        </div>
        <SelectField dense label="Property" value={property} options={properties.map((p) => ({ value: p.id, label: p.title }))} onChange={setProperty} />
        <div style={{ fontWeight: 700, marginTop: 2 }}>Expense lines</div>
        {lines.map((l, i) => (
          <div key={l.key} className="col" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 8 }}>
              <SelectField dense label="Category" value={l.category} options={categories.map((c) => ({ value: c, label: c }))} onChange={(v) => setLine(l.key, { category: v })} disabled={l.ruleId != null} style={{ flex: 5 }} />
              <TextField id={`line-amount-${i}`} dense label="Amount (₹)" value={l.amount} onChange={(v) => setLine(l.key, { amount: v })} filter={filters.amount} inputMode="decimal" style={{ flex: 3 }} />
              <IconButton icon="remove_circle" title={l.ruleId != null ? "Repeating lines are skipped, not removed" : "Remove line"} disabled={lines.length === 1 || l.ruleId != null} onClick={() => setLines((ls) => ls.filter((y) => y.key !== l.key))} />
            </div>
            <div className="row" style={{ gap: 8 }}>
              <TextField dense label="Note (optional)" value={l.note} onChange={(v) => setLine(l.key, { note: v })} style={{ flex: 1 }} />
              {isNew ? (
                <label className="row" style={{ gap: 6, cursor: "pointer", whiteSpace: "nowrap" }}>
                  <input type="checkbox" className="cb" checked={l.repeat} onChange={(e) => setLine(l.key, { repeat: e.target.checked })} />
                  Repeat every month
                </label>
              ) : l.ruleId != null ? (
                <span style={{ fontSize: 12.5, color: "var(--muted)", paddingLeft: 8 }}>Repeats monthly · this month only</span>
              ) : null}
            </div>
          </div>
        ))}
        <div>
          <Button kind="text" icon="add" onClick={() => setLines((ls) => [...ls, { key: seq.current++, index: null, category: null, amount: "", note: "", ruleId: null, repeat: false }])}>
            Add another line
          </Button>
        </div>
        <div style={{ fontWeight: 700 }}>{`Entry total: ${money(total)}`}</div>
        <TextField label="Notes" value={notes} onChange={setNotes} multiline rows={2} />
        <div className="wrap" style={{ gap: 8 }}>
          {attachments.map((a, i) => (
            <span key={`${a.url}-${i}`} className="chip" style={{ background: "#fff", border: "1px solid var(--border)" }}>
              {a.name ? a.name : "Attachment"}
              <button className="icon-btn sm" style={{ width: 20, height: 20 }} title="Remove" onClick={() => setAttachments((x2) => x2.filter((_, j) => j !== i))}>
                <Icon name="cancel" size={16} />
              </button>
            </span>
          ))}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => attach(e.target.files?.[0]).finally(() => (e.target.value = ""))} />
          <Button kind="outline" icon="attach_file" small onClick={() => fileRef.current?.click()}>
            Attach bill
          </Button>
        </div>
        {error ? <div style={{ color: "var(--danger)" }}>{error}</div> : null}
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Cancel
        </Button>
        <Button id="save-expense" disabled={saving} onClick={save} style={{ width: 150 }}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </>
  );
}

function promptText(app: App, title: string, label: string, initial = "", number = false) {
  return app.openDialog<string>((close) => <PromptDialog title={title} label={label} initial={initial} number={number} close={close} />, { width: 420 });
}
function PromptDialog({ title, label, initial, number, close }: { title: string; label: string; initial: string; number: boolean; close: (v?: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <div className="dialog-title">{title}</div>
      <div className="dialog-body">
        <TextField label={label} value={v} onChange={setV} autoFocus filter={number ? filters.amount : undefined} inputMode={number ? "decimal" : undefined} />
      </div>
      <div className="dialog-actions">
        <Button kind="text" onClick={() => close()}>
          Back
        </Button>
        <Button kind="text" onClick={() => close(v.trim())}>
          Save
        </Button>
      </div>
    </>
  );
}

/** Monthly rules: schedule with Skip / Unskip, amount for the months ahead, stop. */
function RulesDialog({ x, props, canWrite, close }: { x: ExpensesApi; props: { id: number; title: string }[]; canWrite: boolean; close: () => void }) {
  const app = useApp();
  const [rules, setRules] = useState<Json[] | null>(null);
  const [open, setOpen] = useState<Json | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRules(await x.rules());
    } catch (e) {
      setError(errorText(e));
    }
  }, [x]);
  useEffect(() => {
    load();
  }, [load]);
  const act = async (call: () => Promise<Json>) => {
    try {
      const r = await call();
      setOpen(r);
      if (r.message != null) app.snack(r.message);
      load();
    } catch (e) {
      app.snack(errorText(e));
    }
  };
  const propTitle = (id: number) => props.find((p) => p.id === id)?.title ?? "Property";
  const now = ymd(today()).substring(0, 7);

  const detail = (r: Json) => {
    const id = Number(r.id);
    const active = r.status === "active";
    return (
      <div>
        {!active ? (
          <div style={{ color: "var(--warning-ink)" }}>This repeat has ended. Its filed months stay in your ledger.</div>
        ) : r.nothing_will_file === true ? (
          <div style={{ color: "var(--warning-ink)" }}>Nothing will file. Unskip a month, or stop the repeat.</div>
        ) : null}
        <div style={{ fontWeight: 700, marginTop: 8 }}>Schedule</div>
        {[...((r.schedule as Json[]) ?? [])].reverse().map((s) => (
          <div key={s.month} className="row" style={{ padding: "6px 0", gap: 8 }}>
            <div className="grow">
              <div style={{ fontSize: 14 }}>{`${s.month} · ${money(Number(s.amount))}`}</div>
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{s.status === "filed" ? "Filed" : s.status === "skipped" ? `Skipped${s.skip_reason ? ` — ${s.skip_reason}` : ""}` : s.status === "removed" ? "Removed" : "Upcoming"}</div>
            </div>
            {!canWrite || !active || s.status === "removed" ? null : s.status === "skipped" ? (
              <Button kind="text" small onClick={() => act(() => x.ruleAction(id, "unskip", { month: s.month }))}>
                Unskip
              </Button>
            ) : (
              <Button
                kind="text"
                small
                onClick={async () => {
                  const reason = await promptText(app, `Skip ${s.month}`, "Reason (optional)");
                  if (reason != null) await act(() => x.ruleAction(id, "skip", { month: s.month, reason }));
                }}
              >
                {String(s.month) <= now ? "Skip (₹0)" : "Skip"}
              </Button>
            )}
          </div>
        ))}
        {canWrite && active ? (
          <>
            <hr className="divider" style={{ margin: "8px 0" }} />
            <div className="wrap" style={{ gap: 8 }}>
              <Button
                kind="outline"
                small
                onClick={async () => {
                  const v = await promptText(app, "Amount for the months ahead", "Amount (₹)", `${Math.round(Number(r.amount))}`, true);
                  const a = parseFloat(v ?? "");
                  if (!isNaN(a)) await act(() => x.updateRule(id, { amount: a }));
                }}
              >
                Edit repeating expense
              </Button>
              <Button
                kind="outline-danger"
                small
                onClick={async () => {
                  const ok = await app.confirm({ title: "Stop repeating?", message: "Months already filed stay in your ledger. Upcoming months won't file.", confirm: "Stop from today", cancel: "Keep repeating" });
                  if (ok) await act(() => x.ruleAction(id, "stop"));
                }}
              >
                Stop repeating
              </Button>
            </div>
          </>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <div className="dialog-title row" style={{ gap: 4 }}>
        {open ? <IconButton icon="arrow_back" title="Back" onClick={() => setOpen(null)} /> : null}
        <span className="grow">{open == null ? "Repeating expenses" : `${open.category} · ${propTitle(Number(open.property_id))}`}</span>
        <IconButton icon="close" title="Close" onClick={close} />
      </div>
      <div className="dialog-body" style={{ paddingBottom: 20, maxHeight: "65vh", overflow: "auto" }}>
        {rules == null ? (
          error ? (
            <div>{error}</div>
          ) : (
            <Loading style={{ height: 100 }} />
          )
        ) : open == null ? (
          rules.length === 0 ? (
            <div>No repeating expenses yet. Tick &quot;Repeat every month&quot; on a line when you add an expense.</div>
          ) : (
            rules.map((r) => (
              <button key={r.id} className="list-tile" style={{ padding: "10px 0" }} onClick={async () => setOpen(await x.rule(Number(r.id)))}>
                <span className="grow">
                  <span style={{ display: "block", fontSize: 15 }}>{`${r.category} · ${money(Number(r.amount))} / month`}</span>
                  <span style={{ display: "block", fontSize: 13, color: "var(--muted)" }}>{`${propTitle(Number(r.property_id))} · from ${r.start_month}${r.status === "active" ? ` · files on day ${r.day}` : ` · ended ${r.end_month}`}`}</span>
                </span>
                <Icon name="chevron_right" />
              </button>
            ))
          )
        ) : (
          detail(open)
        )}
      </div>
    </>
  );
}
