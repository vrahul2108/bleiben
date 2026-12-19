/** Small, static product screens for the homepage (sample properties and figures). */
import React, { ReactNode } from "react";

/** Channel colours used across the homepage mocks. */
export const CH: Record<string, [string, string]> = {
  air: ["Airbnb", "#d6297f"],
  bdc: ["Booking.com", "var(--forest)"],
  vrbo: ["Vrbo", "var(--violet)"],
  ag: ["Agoda", "var(--peach)"],
  dir: ["Direct site", "var(--ink)"],
  walk: ["Walk-in", "var(--lilac)"],
  blk: ["Blocked", "#d8d6db"],
};

const Dot = ({ k }: { k: string }) => <i className="hm-dot" style={{ background: CH[k][1] }} />;
const Row = ({ a, b }: { a: ReactNode; b: ReactNode }) => (
  <div className="hm-lrow">
    <span>{a}</span>
    <span>{b}</span>
  </div>
);
const Head = ({ t, s }: { t: string; s: string }) => (
  <div className="hm-mhd">
    {t}
    <span>{s}</span>
  </div>
);

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const Bk = ({ k, span, children }: { k: string; span: number; children: ReactNode }) => (
  <span className={`hm-bk k-${k}`} style={{ gridColumn: `span ${span}` }}>
    {children}
  </span>
);
const C = () => <span className="hm-c" />;

export const CalMock = () => (
  <div className="hm-mock">
    <Head t="Calendar" s="This week · sample" />
    <div className="hm-mcal">
      <span />
      {DAYS.map((d) => (
        <b key={d}>{d}</b>
      ))}
      <span className="hm-rm">Cedar Cabin</span>
      <Bk k="air" span={3}>Airbnb · Ishaan</Bk>
      <C />
      <Bk k="bdc" span={3}>Booking · Leah</Bk>
      <span className="hm-rm">Riverside Loft</span>
      <C />
      <Bk k="vrbo" span={4}>Vrbo · Kabir</Bk>
      <Bk k="blk" span={2}>Owner</Bk>
      <span className="hm-rm">Tea Garden</span>
      <Bk k="dir" span={3}>Direct · Tanvi</Bk>
      <C />
      <C />
      <C />
      <C />
      <span className="hm-rm">Lake House</span>
      <C />
      <Bk k="air" span={2}>Airbnb · Zara</Bk>
      <Bk k="ag" span={3}>Agoda · Dev</Bk>
      <C />
    </div>
  </div>
);

export const SyncMock = () => (
  <div className="hm-mock">
    <Head t="Channels" s="Lake House · sample" />
    {(
      [
        ["air", "Booked"],
        ["bdc", "Closed"],
        ["vrbo", "Closed"],
        ["ag", "Closed"],
        ["dir", "Closed"],
      ] as const
    ).map(([k, s]) => (
      <Row
        key={k}
        a={
          <span className="hm-chname">
            <Dot k={k} />
            {CH[k][0]}
          </span>
        }
        b={<b style={{ fontWeight: 500, color: s === "Booked" ? "var(--ink)" : "var(--forest)" }}>{s}</b>}
      />
    ))}
  </div>
);

export const OfflineMock = () => (
  <div className="hm-mock">
    <Head t="New booking" s="Walk-in · sample" />
    <div className="hm-chips">
      {["WhatsApp guest", "GST invoice", "Guest ID", "Meal add-on", "Airport pickup"].map((c) => (
        <span key={c}>{c}</span>
      ))}
    </div>
    <div className="hm-mnote">
      <b>Old Town Studio, Jaipur</b>
      <span>2 nights · closed on every channel</span>
    </div>
  </div>
);

export const SiteMock = () => (
  <div className="hm-mock hm-site">
    <div className="hm-chrome">
      <i />
      <i />
      <i />
    </div>
    <div className="hm-ph" style={{ backgroundImage: "url(/home/hillside-house.webp)" }}>
      <div className="hm-bk2">
        <div>
          <b>Tea Garden Villa</b>
          <span>Munnar · sample property</span>
        </div>
        <em>Book direct</em>
      </div>
    </div>
  </div>
);

const BARS = [38, 46, 41, 58, 64, 52, 70, 78, 66, 82, 74, 90];
export const ExpMock = () => (
  <div className="hm-mock hm-profit">
    <Head t="Net profit · October" s="sample" />
    <div>
      <strong>₹68K</strong>
      <span className="hm-up">↑ 18%</span>
    </div>
    <div className="hm-bars">
      {BARS.map((h, i) => (
        <i key={i} className={i === BARS.length - 1 ? "hi" : undefined} style={{ height: `${h}%` }} />
      ))}
    </div>
  </div>
);

const People = ({ list }: { list: [string, string, string, string][] }) => (
  <div className="hm-inbox">
    {list.map(([l, k, n, t]) => (
      <div key={n}>
        <i style={{ background: CH[k][1], color: k === "walk" ? "#2a1650" : "#fff" }}>{l}</i>
        <b>
          {n}
          <span>{t}</span>
        </b>
      </div>
    ))}
  </div>
);

export const InboxMock = () => (
  <div className="hm-mock">
    <Head t="Inbox" s="All channels · sample" />
    <People
      list={[
        ["A", "air", "Anya", "Is early check-in possible?"],
        ["M", "bdc", "Marc", "Thank you, see you Friday"],
        ["T", "dir", "Tanvi", "Can we add one more guest?"],
      ]}
    />
  </div>
);

export const TeamMock = () => (
  <div className="hm-mock">
    <Head t="Team" s="sample" />
    <People
      list={[
        ["O", "dir", "Owner", "Everything"],
        ["C", "vrbo", "Co-host", "Calendar and guests"],
        ["K", "walk", "Caretaker", "Today's arrivals"],
      ]}
    />
  </div>
);

export const AnalyticsMock = () => (
  <div className="hm-mock">
    <Head t="Analytics" s="Coming soon" />
    <div className="hm-kpis">
      <div>
        <span>Occupancy</span>
        <strong>—</strong>
      </div>
      <div>
        <span>Direct share</span>
        <strong>—</strong>
      </div>
    </div>
    <div className="hm-bars">
      {[30, 40, 35, 50, 45, 60, 55, 65].map((h, i) => (
        <i key={i} style={{ height: `${h}%`, opacity: 0.5 }} />
      ))}
    </div>
  </div>
);

export const ListingsMock = () => (
  <div className="hm-mock">
    <Head t="Smart listings" s="Riverside Loft · sample" />
    <Row a="Whole home" b={<span className="hm-small">4 guests</span>} />
    <Row a="Room 1, river view" b={<span className="hm-small">2 guests</span>} />
    <Row a="Room 2, garden" b={<span className="hm-small">2 guests</span>} />
    <div className="hm-small hm-mfoot">Book one room and the whole-home listing closes.</div>
  </div>
);

export const BulkMock = () => (
  <div className="hm-mock">
    <Head t="Bulk pricing" s="Long weekend · sample" />
    {(
      [
        ["Cedar Cabin", "₹8.0k", "₹9.2k"],
        ["Lake House", "₹7.0k", "₹8.0k"],
        ["Tea Garden Villa", "₹9.2k", "₹10.2k"],
      ] as const
    ).map(([a, b, c]) => (
      <Row
        key={a}
        a={a}
        b={
          <span>
            <s className="hm-small">{b}</s> <b style={{ fontWeight: 500, color: "var(--forest)" }}>{c}</b>
          </span>
        }
      />
    ))}
    <div className="hm-small hm-mfoot">One edit, every home, every channel.</div>
  </div>
);

/** Five channels over three nights: the first booked, the rest closed by sync. */
export const ChannelGridMock = () => (
  <div className="hm-mock">
    <Head t="Lake House · Fri to Sun" s="sample" />
    {["air", "bdc", "vrbo", "ag", "dir"].map((k, i) => (
      <div key={k} className="hm-chgrid">
        <span className="hm-chname">
          <Dot k={k} />
          {CH[k][0]}
        </span>
        {[0, 1, 2].map((n) => (
          <span key={n} className={i ? "cl" : "bk"}>
            {i ? "Closed" : "Booked"}
          </span>
        ))}
      </div>
    ))}
  </div>
);
