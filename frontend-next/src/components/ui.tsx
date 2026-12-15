"use client";

import React, { CSSProperties, ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { InputFilter } from "@/lib/inputRules";

/** Material Symbols icon (Flutter `Icons.<name>_outlined` → name). */
export function Icon({ name, size = 20, color, fill, style, className }: { name: string; size?: number; color?: string; fill?: boolean; style?: CSSProperties; className?: string }) {
  return (
    <span aria-hidden className={`ms${fill ? " fill" : ""}${className ? " " + className : ""}`} style={{ fontSize: size, width: size, height: size, color, ...style }}>
      {name}
    </span>
  );
}

export function Spinner({ small, light, style }: { small?: boolean; light?: boolean; style?: CSSProperties }) {
  return <div className={`spinner${small ? " sm" : ""}${light ? " light" : ""}`} style={style} />;
}

export function Loading({ style }: { style?: CSSProperties }) {
  return (
    <div className="center" style={{ padding: 40, ...style }}>
      <Spinner />
    </div>
  );
}

type BtnKind = "primary" | "outline" | "text" | "danger" | "text-danger" | "outline-danger" | "clay";

export function Button({
  children,
  onClick,
  kind = "primary",
  icon,
  disabled,
  busy,
  block,
  small,
  style,
  title,
  type = "button",
  id,
  className,
}: {
  className?: string;
  children?: ReactNode;
  onClick?: (e: React.MouseEvent) => void;
  kind?: BtnKind;
  icon?: string;
  disabled?: boolean;
  busy?: boolean;
  block?: boolean;
  small?: boolean;
  style?: CSSProperties;
  title?: string;
  type?: "button" | "submit";
  id?: string;
}) {
  const cls = {
    primary: "",
    outline: "outline",
    text: "text",
    danger: "danger",
    "text-danger": "text danger",
    "outline-danger": "outline danger",
    clay: "clay",
  }[kind];
  return (
    <button id={id} type={type} title={title} className={`btn ${cls}${block ? " block" : ""}${small ? " sm" : ""}${className ? ` ${className}` : ""}`} style={style} disabled={disabled || busy} onClick={onClick}>
      {busy ? <Spinner small light={kind === "primary" || kind === "danger" || kind === "clay"} /> : icon ? <Icon name={icon} size={18} /> : null}
      {busy && kind === "primary" ? null : children}
    </button>
  );
}

export function IconButton({ icon, onClick, title, disabled, color, size = 20, small, outlined, style, badge, id, fill }: { fill?: boolean; icon: string; onClick?: (e: React.MouseEvent) => void; title?: string; disabled?: boolean; color?: string; size?: number; small?: boolean; outlined?: boolean; style?: CSSProperties; badge?: number; id?: string }) {
  return (
    <button id={id} type="button" className={`icon-btn${small ? " sm" : ""}${outlined ? " outlined" : ""}`} title={title} aria-label={title} disabled={disabled} onClick={onClick} style={{ color, position: "relative", ...style }}>
      <Icon name={icon} size={size} fill={fill} />
      {badge ? (
        <span className="badge" style={{ position: "absolute", top: 2, right: 0 }}>
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export interface FieldProps {
  label?: string;
  value: string;
  onChange?: (v: string) => void;
  filter?: InputFilter;
  error?: string | null;
  helper?: string;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  multiline?: boolean;
  rows?: number;
  maxLength?: number;
  prefix?: ReactNode;
  prefixText?: string;
  suffix?: ReactNode;
  onSubmit?: () => void;
  onBlur?: () => void;
  onClick?: () => void;
  dense?: boolean;
  style?: CSSProperties;
  inputStyle?: CSSProperties;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
  id?: string;
  name?: string;
  showCounter?: boolean;
  /** Field fill colour (InputDecoration.fillColor), e.g. var(--mist). */
  fill?: string;
  /** No outline until focused (filled field with BorderSide.none). */
  borderless?: boolean;
}

/** Outlined text field with a floating label (Material TextFormField). */
export function TextField(p: FieldProps) {
  const gen = useId();
  const id = p.id ?? gen;
  const change = (raw: string) => {
    let v = p.filter ? p.filter(raw, p.value) : raw;
    if (p.maxLength != null) v = v.slice(0, p.maxLength);
    p.onChange?.(v);
  };
  const common = {
    id,
    name: p.name,
    value: p.value,
    placeholder: p.placeholder ?? " ",
    disabled: p.disabled,
    readOnly: p.readOnly || p.onClick != null,
    autoFocus: p.autoFocus,
    onBlur: p.onBlur,
    onClick: p.onClick,
    style: { cursor: p.onClick ? "pointer" : undefined, ...p.inputStyle },
  };
  const floated = !!p.placeholder || !!p.prefixText;
  return (
    <div className={`field${p.error ? " error" : ""}${p.disabled ? " disabled" : ""}${p.label ? "" : " no-label"}${p.dense ? " dense" : ""}${p.borderless ? " borderless" : ""}`} style={{ ...(p.fill ? ({ "--field-fill": p.fill } as CSSProperties) : {}), ...p.style }}>
      <div className={`field-box${p.prefix ? " has-prefix" : ""}${floated ? " floated" : ""}`}>
        {p.prefix ? <span className="field-prefix">{p.prefix}</span> : null}
        {p.prefixText ? <span className="field-prefix-text">{p.prefixText}</span> : null}
        {p.multiline ? (
          <textarea {...common} rows={p.rows ?? 3} onChange={(e) => change(e.target.value)} />
        ) : (
          <input
            {...common}
            type={p.type ?? "text"}
            inputMode={p.inputMode}
            autoComplete={p.autoComplete}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && p.onSubmit) {
                e.preventDefault();
                p.onSubmit();
              }
            }}
          />
        )}
        {p.label ? <label htmlFor={id}>{p.label}</label> : null}
        {p.suffix ? <span className="field-suffix">{p.suffix}</span> : null}
      </div>
      {p.error || p.helper || (p.showCounter && p.maxLength) ? (
        <div className="row field-help">
          <span className="grow">{p.error || p.helper}</span>
          {p.showCounter && p.maxLength ? <span>{`${p.value.length}/${p.maxLength}`}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
  error,
  helper,
  disabled,
  dense,
  style,
  placeholder,
  fill,
  borderless,
}: {
  fill?: string;
  borderless?: boolean;
  label?: string;
  value: T | null | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  error?: string | null;
  helper?: string;
  disabled?: boolean;
  dense?: boolean;
  style?: CSSProperties;
  placeholder?: string;
}) {
  const id = useId();
  const idx = options.findIndex((o) => o.value === value);
  return (
    <div className={`field${error ? " error" : ""}${disabled ? " disabled" : ""}${label ? "" : " no-label"}${dense ? " dense" : ""}${borderless ? " borderless" : ""}`} style={{ ...(fill ? ({ "--field-fill": fill } as CSSProperties) : {}), ...style }}>
      <div className={`field-box${idx >= 0 ? " floated" : ""}`}>
        <select id={id} value={idx < 0 ? "" : String(idx)} disabled={disabled} onChange={(e) => onChange(options[Number(e.target.value)].value)}>
          {idx < 0 ? (
            <option value="" disabled>
              {placeholder ?? ""}
            </option>
          ) : null}
          {options.map((o, i) => (
            <option key={i} value={String(i)}>
              {o.label}
            </option>
          ))}
        </select>
        {label ? <label htmlFor={id}>{label}</label> : null}
        <Icon name="arrow_drop_down" size={22} className="select-caret" />
      </div>
      {error || helper ? <div className="field-help">{error || helper}</div> : null}
    </div>
  );
}

export function Switch({ checked, onChange, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; id?: string }) {
  return (
    <label className="switch">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

/** Switch row with title and subtitle (SwitchListTile). */
export function SwitchTile({ title, subtitle, checked, onChange, disabled, style }: { title: ReactNode; subtitle?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; style?: CSSProperties }) {
  return (
    <label className="row" style={{ gap: 16, padding: "8px 0", cursor: disabled ? "default" : "pointer", ...style }}>
      <div className="grow">
        <div style={{ fontSize: 15 }}>{title}</div>
        {subtitle ? <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{subtitle}</div> : null}
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} />
    </label>
  );
}

export function CheckboxTile({ title, subtitle, checked, onChange, disabled, style }: { title: ReactNode; subtitle?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; style?: CSSProperties }) {
  return (
    <label className="row" style={{ gap: 12, padding: "6px 0", cursor: disabled ? "default" : "pointer", alignItems: "flex-start", ...style }}>
      <input type="checkbox" className="cb" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 2 }} />
      <div className="grow">
        <div style={{ fontSize: 14.5 }}>{title}</div>
        {subtitle ? <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{subtitle}</div> : null}
      </div>
    </label>
  );
}

export function Tabs({ tabs, index, onChange, style }: { tabs: ReactNode[]; index: number; onChange: (i: number) => void; style?: CSSProperties }) {
  return (
    <div className="tabs hide-scrollbar" style={style} role="tablist">
      {tabs.map((t, i) => (
        <button key={i} role="tab" aria-selected={i === index} className={`tab${i === index ? " active" : ""}`} onClick={() => onChange(i)}>
          {t}
        </button>
      ))}
    </div>
  );
}

export function Chip({ children, icon, selected, onClick, style, stadium, dark, title }: { children: ReactNode; icon?: string; selected?: boolean; onClick?: () => void; style?: CSSProperties; stadium?: boolean; dark?: boolean; title?: string }) {
  const cls = `chip${onClick ? " choice" : ""}${selected ? " selected" : ""}${stadium ? " stadium" : ""}${dark ? " dark-selected" : ""}`;
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} style={style} title={title}>
        {icon ? <Icon name={icon} size={16} /> : null}
        {children}
      </button>
    );
  return (
    <span className={cls} style={style} title={title}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </span>
  );
}

export function Avatar({ initial, src, size = 36, bg, color, style }: { initial?: string | null; src?: string | null; size?: number; bg?: string; color?: string; style?: CSSProperties }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42, background: bg, color, ...style }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" /> : initial ? initial : <Icon name="person" size={size * 0.6} />}
    </span>
  );
}

export interface MenuItem<T> {
  value: T;
  label: ReactNode;
  icon?: string;
  danger?: boolean;
  disabled?: boolean;
}

/** Button that opens a popup menu (PopupMenuButton). */
export function PopupMenu<T>({ items, onSelect, children, title, align = "right", style }: { items: (MenuItem<T> | null | false)[]; onSelect: (v: T) => void; children?: ReactNode; title?: string; align?: "left" | "right"; style?: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const list = items.filter(Boolean) as MenuItem<T>[];
  return (
    <div ref={ref} style={{ position: "relative", display: "inline-flex", ...style }}>
      <span
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        style={{ display: "inline-flex" }}
      >
        {children ?? <IconButton icon="more_vert" title={title ?? "More"} />}
      </span>
      {open ? (
        <div className="menu" style={{ top: "100%", [align]: 0 }} onClick={(e) => e.stopPropagation()}>
          {list.map((it, i) => (
            <button
              key={i}
              type="button"
              className={`menu-item${it.danger ? " danger" : ""}`}
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                onSelect(it.value);
              }}
            >
              {it.icon ? <Icon name={it.icon} size={19} /> : null}
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Breakpoint hook (MediaQuery width). */
export function useWidth(): number {
  const [w, setW] = useState(1280);
  useLayoutEffect(() => {
    const f = () => setW(window.innerWidth);
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return w;
}

export function SectionTitle({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, ...style }}>{children}</div>;
}

export function Empty({ icon, title, subtitle, action }: { icon?: string; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="col" style={{ alignItems: "center", textAlign: "center", padding: "48px 24px", gap: 8 }}>
      {icon ? <Icon name={icon} size={40} color="var(--forest)" /> : null}
      <div style={{ fontSize: 18, fontWeight: 600 }}>{title}</div>
      {subtitle ? <div className="muted" style={{ maxWidth: 460 }}>{subtitle}</div> : null}
      {action ? <div style={{ marginTop: 10 }}>{action}</div> : null}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="col" style={{ alignItems: "center", padding: 32, gap: 10, textAlign: "center" }}>
      <div style={{ color: "var(--danger)" }}>{message}</div>
      {onRetry ? (
        <Button kind="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
