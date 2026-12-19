# Channex certification, test channels and pilot

Phase 6 of the Channel Manager ([architecture.md](architecture.md) §7). Channex gives production access only after a PMS passes its self-certification ([PMS certification tests](https://docs.channex.io/api-v.1-documentation/pms-certification-tests.md)). The steps marked **You** need a person with the staging account and must be done by hand. Channex rejects tests run from scripts.

## 1. What Bleiben already does for each requirement

| Channex requirement | Where in Bleiben |
|---|---|
| Reacts to price and availability edits as they happen (no DB polling) | Calendar, bookings and blocks call `enqueueAri` on every change (`backend/src/routes/calendar.js`, `bookings.js`, `public.js`, `properties.js`) |
| Outbox that batches changes | `createAriOutbox` in `backend/src/channex/service.js`. Edits wait 10 s (`CHANNEX_ARI_DEBOUNCE_MS`), at most 30 s after the first (`CHANNEX_ARI_MAX_WAIT_MS`), then go out as one availability call and one restrictions call per property |
| 20 ARI calls a minute | Same outbox. At least 6.5 s between calls of one kind per property (≈ 9 + 9 a minute). The send slots are reserved in the database (`channex_ari_slots`, `db.reserveSlot`), so the limit holds across every API instance and worker, not per process |
| Retry and backoff on 429 / 5xx | `client.js` retries with backoff. Failed outbox jobs are retried with growing delays and shown in Sync log with a Retry button |
| Bookings by webhook, from `booking_revisions`, acknowledged | `POST /api/public/webhooks/channex` (HMAC checked) plus a one-minute feed poll. A revision is acked only after it's saved (`processBookingRevision`) |
| Mapping between Bleiben rooms and Channex ids | `rooms.channex_room_type_id`, `rooms.channex_rate_plan_id`, `properties.channex_property_id` |
| Deltas only; full sync at most once a day | Only changed date ranges are sent. **Full sync** (Channel Manager → Rooms & rates) sends 500 days for every room in two calls and is blocked for 24 h after it runs. No timed full syncs |
| Task IDs for the form | Channel Manager → Sync log shows each update's task ID (selectable, to copy). The full sync's IDs are marked "Full sync" |
| Property type and timezone set | Sent with every property sync (`buildPropertyPayload`) |

## 2. Adaptations to declare on the form

- **One rate plan per room.** Bleiben sells each room at one price ("Room - Standard"). There is no Bed & Breakfast plan. Run tests 3–8 with two rooms (Twin Room, Double Room), each with its one rate plan, and say so. Channel-specific price rules (Rules tab) create derived rate plans, but those are channel markups, not separate products.
- **Currency.** Bleiben properties are priced in INR. The guide asks for USD. Create the test property in INR and say so, or ask Channex whether INR is fine.
- **Minimum stay:** both **arrival** and **through** are sent with every restriction update (`min_stay_arrival`, `min_stay_through`). The calendar sets one minimum stay, which is used for both unless a rate plan sets its own "through" value. Each property also sends its min stay type (both, arrival or through, in Channel Manager → property settings) so channels read the right one.
- **Restrictions supported:** price, min stay, max stay, stop sell, closed to arrival, closed to departure.
- **Credit cards:** not needed. Bleiben takes payments itself and does not store card details. Not PCI-certified, and no PCI vault in use.

## 3. Running the tests (**You**, on staging)

Set `CHANNEX_API_KEY` (staging) in `backend/.env`, start the API, and sign in as a test host.

1. **Property setup.** Create the property "Test Property - Bleiben" (type and city filled in) with two rooms: Twin Room (2 guests) and Double Room (2 guests). Give them different base prices. Publish it, then open Channel Manager → Channels so it's created on Channex. In Calendar, set a few weeks of varied prices, blocks and min stays so the data looks real (Channex flags uniform values).
2. **Test 1, full sync.** Channel Manager → Rooms & rates → **Full sync**. Copy the two task IDs from Sync log (rows marked "Full sync").
3. **Tests 2–8, prices and restrictions.** In Calendar, select the dates in the guide and set the price, min stay, stop sell or CTA/CTD. Make all edits of one test **within 10 seconds of each other** (or set `CHANNEX_ARI_DEBOUNCE_MS=30000` for the session) so they go out as the one batched call the test expects. Wait for the Sync log row to show **Sent**, then copy its task ID.
4. **Tests 9–10, availability.** Set the Twin Room to 8 units and the Double Room to 1, then create bookings or blocks on the guide's dates to reach 7 and 0 (test 9), and 3 and 4 (test 10). Copy the task IDs.
5. **Test 11, bookings.** Connect a Booking.com test hotel (section 4) or use Channex's "Booking CRS" app. Create a booking, change it, then cancel it. Each should appear in Reservations and in Channel Manager → Bookings with its history. Sync log → From channels shows each revision as Done (acked).
6. **Tests 12–13.** Answer from section 1: the outbox pacing and the delta-only rule.
7. **Submit** task IDs, adaptations (section 2) and extra answers at the form linked in the guide.
8. **Live review.** Channex will ask for ad-hoc edits on a screenshare and look at the outbox, retry and mapping code. The files are listed in section 1.

## 4. Test channels (**You**)

**Booking.com (staging, API-only test hotels).** In Channel Manager → Channels, connect Booking.com with one of the test hotel IDs from [Channex's guide](https://docs.channex.io/guides/test-account-for-booking.com.md) that has a currency you can price in. Map the rooms **and** rate plans, then activate. Make a test booking at `https://secure.booking.com/book.html?hotel_id=<ID>&test=1` with the test Visa card listed in that guide. If you see "Channel Already Exists", try another ID or email Channex support. Test channels get removed now and then.

**Airbnb.** Staging connects to a real Airbnb host account and a real listing. Don't create fake listings (Airbnb may block the account). Connect, check availability, prices and min stay in Inventory, map, activate, test a booking request and messages, then **unmap** when done.

## 5. Going live and the pilot

After Channex approves and sends production credentials:

1. In the production `backend/.env`: `CHANNEX_BASE_URL=https://app.channex.io/api/v1` and the production `CHANNEX_API_KEY`. Keep `CHANNEX_WEBHOOK_SECRET` set.
2. Restart the API. `GET /api/channels/channex/status` should say connected.
3. Register the webhook once: `POST /api/channels/channex/webhooks/setup` (as an admin). It points Channex at `${API_BASE_URL}/api/public/webhooks/channex`, so `API_BASE_URL` must be the public HTTPS address.
4. Start with a few pilot hosts. For each one:
   - Check rooms, prices and photos before connecting.
   - Connect one channel first.
   - Check the Mapping tab for unmapped rooms.
   - Send Content.
   - Run the Channel check (Inventory tab). It should say channels match.
5. Watch during the pilot:
   - **Overview:** "Needs attention" and sync health.
   - **Sync log:** failed updates.
   - **The nightly Channel check alert:** channels differ.
   - **Bookings:** waiting to import.
   - Each alert also reaches the host as a notification.
6. Widen to more hosts once a week passes with no failed updates or mismatches you can't explain.
