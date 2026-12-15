"use client";

import React, { useState } from "react";
import { Icon } from "./ui";

/**
 * The Stitch search bar: four boxed fields (Where to? · Check in · Check out ·
 * Guests) and a primary button, on a glass card. It only renders — the page
 * owns the state and does the searching.
 */
export function GuestSearchBar({
  where,
  onWhere,
  onWhereSubmit,
  suggestions,
  checkIn,
  checkOut,
  onPickDates,
  guests,
  onPickGuests,
  onGo,
  goLabel,
  ids = {},
}: {
  where: string;
  onWhere: (v: string) => void;
  /** Enter in the field, or a suggestion picked (with the picked value). */
  onWhereSubmit: (v: string) => void;
  suggestions: string[];
  checkIn: string;
  checkOut: string;
  onPickDates: () => void;
  guests: string;
  onPickGuests: () => void;
  onGo: () => void;
  goLabel: string;
  ids?: { where?: string; checkIn?: string; checkOut?: string; guests?: string; go?: string };
}) {
  const [focus, setFocus] = useState(false);
  const t = where.trim().toLowerCase();
  const list = (t ? suggestions.filter((c) => c.toLowerCase().includes(t)) : suggestions).slice(0, 8);
  const label = (icon: string, text: string, htmlFor?: string) => (
    <label className="g-field-label" htmlFor={htmlFor}>
      <Icon name={icon} size={15} />
      {text}
    </label>
  );
  return (
    <div className="g-search" role="search">
      <div className="g-field" style={{ cursor: "text" }}>
        {label("location_on", "Where to?", ids.where)}
        <input
          id={ids.where}
          value={where}
          placeholder="Search destination or property"
          autoComplete="off"
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          onChange={(e) => onWhere(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              setFocus(false);
              onWhereSubmit(where);
            }
          }}
        />
        {focus && list.length ? (
          <div className="menu" style={{ top: "calc(100% + 6px)", left: 0, minWidth: 260 }}>
            {list.map((c) => (
              <button
                key={c}
                className="menu-item"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onWhere(c);
                  setFocus(false);
                  onWhereSubmit(c);
                }}
              >
                <Icon name="location_on" size={16} color="var(--muted)" />
                {c}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <button type="button" id={ids.checkIn} className="g-field" onClick={onPickDates}>
        {label("calendar_today", "Check in")}
        <span className="g-field-value">{checkIn}</span>
      </button>
      <button type="button" id={ids.checkOut} className="g-field" onClick={onPickDates}>
        {label("calendar_today", "Check out")}
        <span className="g-field-value">{checkOut}</span>
      </button>
      <button type="button" id={ids.guests} className="g-field" onClick={onPickGuests}>
        {label("person", "Guests")}
        <span className="g-field-value">{guests}</span>
      </button>
      <button type="button" id={ids.go} className="g-search-go" onClick={onGo}>
        <Icon name="search" size={20} color="#fff" />
        {goLabel}
      </button>
    </div>
  );
}
