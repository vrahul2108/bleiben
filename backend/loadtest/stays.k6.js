// Load test (report WEB-3 / coverage gaps): guests browsing stay pages,
// asking for quotes and booking. Run against a STAGING or local API only —
// it creates real booking requests:
//   k6 run -e API=http://127.0.0.1:8799 -e SLUG=e2e-pine-cottage backend/loadtest/stays.k6.js
// (start the seeded API with: node backend/scripts/e2e-server.mjs)
// Record p95 latency and the error rate before and after a change.
import http from "k6/http";
import { check, sleep } from "k6";

const API = __ENV.API || "http://127.0.0.1:8799";
const SLUG = __ENV.SLUG || "e2e-pine-cottage";

export const options = {
  scenarios: {
    guests: { executor: "ramping-vus", stages: [{ duration: "1m", target: 50 }, { duration: "8m", target: 200 }, { duration: "1m", target: 0 }] },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:browse}": ["p(95)<500"],
    "http_req_duration{kind:quote}": ["p(95)<800"],
    "http_req_duration{kind:book}": ["p(95)<1500"],
  },
};

const ymd = (d) => d.toISOString().slice(0, 10);

export default function () {
  const json = { headers: { "Content-Type": "application/json" } };
  check(http.get(`${API}/api/public/marketplace/stays?page=1&page_size=24`, { tags: { kind: "browse" } }), { "search 200": (r) => r.status === 200 });
  const stay = http.get(`${API}/api/public/stays/${SLUG}`, { tags: { kind: "browse" } });
  check(stay, { "stay 200": (r) => r.status === 200 });
  const rooms = stay.json("rooms") || [];
  sleep(1);

  // Random 2-night stay 30–300 days out, so bookings rarely collide.
  const start = new Date(Date.now() + (30 + Math.floor(Math.random() * 270)) * 86400000);
  const end = new Date(start.getTime() + 2 * 86400000);
  const body = { check_in: ymd(start), check_out: ymd(end), adults: 2, children: 0 };
  check(http.post(`${API}/api/public/stays/${SLUG}/quote`, JSON.stringify(body), { ...json, tags: { kind: "quote" } }), { "quote 200": (r) => r.status === 200 });
  sleep(1);

  // One in ten guests books.
  if (rooms.length && Math.random() < 0.1) {
    const book = http.post(
      `${API}/api/public/stays/${SLUG}/book`,
      JSON.stringify({ ...body, room_id: rooms[0].id, guest: { name: "Load Test", phone: "9876543210", email: `load${__VU}x${__ITER}@example.test` } }),
      { ...json, tags: { kind: "book" } },
    );
    // 409 = dates just taken by another virtual guest: expected under load.
    check(book, { "book 2xx/409": (r) => (r.status >= 200 && r.status < 300) || r.status === 409 });
  }
  sleep(1);
}
