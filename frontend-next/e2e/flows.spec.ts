import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

// Seeded by backend/scripts/e2e-server.mjs.
const seedFile = path.resolve(__dirname, "../../backend/data/e2e-seed.json");

async function seed(): Promise<{ api: string; hostEmail: string; slug: string; propertyTitle: string }> {
  for (let i = 0; i < 100; i += 1) {
    if (fs.existsSync(seedFile)) return JSON.parse(fs.readFileSync(seedFile, "utf8"));
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("The e2e API didn't seed its data");
}

/** Signs in through the login page; the test API shows the OTP on screen (dev mode). */
async function logIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email *").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  const hint = page.getByText(/Your OTP is \d{6}/);
  await expect(hint).toBeVisible();
  const code = (await hint.textContent())!.match(/\d{6}/)![0];
  await page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first().fill(code);
  // Six digits may already have signed in; otherwise press Verify.
  const verify = page.getByRole("button", { name: "Verify" });
  if (await verify.isVisible().catch(() => false)) await verify.click().catch(() => {});
  // Signed in: the app leaves the login page.
  await expect(page).not.toHaveURL(/\/login/);
}

function nextMonthDays() {
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth() + 1, 10);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 12);
  const key = (x: Date) => `cal-day-${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return { start: key(start), end: key(end) };
}

test("host logs in and sees the dashboard", async ({ page }) => {
  const s = await seed();
  await logIn(page, s.hostEmail);
  await page.goto("/host");
  await expect(page).toHaveURL(/\/host\/dashboard/);
  await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();

  // Report SEC-7: no token where page scripts can read it; the HttpOnly cookie keeps the sign-in.
  const stored = await page.evaluate(() => ({ keys: Object.keys(localStorage), cookie: document.cookie }));
  expect(stored.keys.filter((k) => /token/i.test(k))).toEqual([]);
  expect(stored.cookie).not.toContain("bleiben_refresh");
  const cookie = (await page.context().cookies()).find((c) => c.name === "bleiben_refresh");
  expect(cookie?.httpOnly).toBe(true);
  await page.reload();
  await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();
});

test("guest finds the stay in the marketplace", async ({ page }) => {
  const s = await seed();
  await page.goto("/stays");
  await expect(page.getByText(s.propertyTitle).first()).toBeVisible();
  await page.goto(`/p/${s.slug}`);
  await expect(page.locator("#booking-card")).toBeVisible();
});

test("guest books with a test payment, then the host cancels it", async ({ page }) => {
  const s = await seed();
  await page.goto(`/p/${s.slug}`);

  // Dates: the 10th–12th of next month.
  await page.locator("#pick-dates").click();
  const { start, end } = nextMonthDays();
  const picker = page.getByRole("dialog");
  if (!(await picker.locator(`[data-key="${start}"]`).isVisible())) await picker.getByRole("button", { name: "Next month" }).click();
  await picker.locator(`[data-key="${start}"]`).click();
  await picker.locator(`[data-key="${end}"]`).click();
  await page.locator("#picker-apply").click();

  // Room, then guest details.
  const goToRooms = page.locator("#go-to-rooms");
  if (await goToRooms.isVisible()) await goToRooms.click();
  // With one room it is already selected.
  const select = page.getByRole("button", { name: "Select", exact: true }).first();
  if (await select.isVisible()) await select.click();
  await page.locator("#continue-booking").click();
  await page.locator("#guest-name input, input#guest-name").first().fill("Ravi Kumar");
  await page.locator("#guest-email input, input#guest-email").first().fill("ravi.e2e@example.test");
  await page.locator("#guest-phone input, input#guest-phone").first().fill("9876543210");
  await page.locator("#book-now").click();

  // Test-mode payment.
  await page.getByRole("button", { name: /^Pay ₹/ }).click();
  await page.locator("#test-pay").click();
  const done = page.locator("#booking-done");
  await expect(done).toBeVisible();
  const code = (await page.getByText(/booking BLB-[0-9A-F]{6}/i).first().textContent())!.match(/BLB-[0-9A-F]{6}/)![0];

  // The host sees it in Reservations and cancels it.
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await logIn(page, s.hostEmail);
  await page.goto("/host");
  await page.getByRole("button", { name: "Reservations" }).click();
  await page.getByText(code).first().click();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByLabel(/Reason/).fill("E2E test");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
});
