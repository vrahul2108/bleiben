import { config } from "../config.js";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class ChannexError extends Error {
  /** Error returned by the Channex REST API or transport layer. */
  constructor(message, { status = 502, code = "channex_error", details = null } = {}) {
    super(message);
    this.name = "ChannexError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildUrl(baseUrl, path, query) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}${cleanPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function parseErrorBody(payload, status) {
  const err = payload?.errors;
  if (err && typeof err === "object") {
    return {
      code: err.code || `http_${status}`,
      message: err.title || err.detail || `Channex API error (${status})`,
      details: err.details ?? err,
    };
  }
  return {
    code: `http_${status}`,
    message: `Channex API error (${status})`,
    details: payload ?? null,
  };
}

function retryDelayMs(res, attempt, baseDelayMs) {
  const retryAfter = Number(res?.headers?.get?.("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(30_000, retryAfter * 1000);
  }
  return baseDelayMs * 2 ** attempt;
}

/**
 * Creates a Channex v1 REST client using `user-api-key` auth with
 * bounded exponential backoff on 429 and 5xx responses.
 */
export function createChannexClient({
  baseUrl = config.channex.baseUrl,
  apiKey = config.channex.apiKey,
  fetchImpl = fetch,
  maxRetries = 2,
  baseDelayMs = 300,
} = {}) {
  const configured = Boolean(apiKey && String(apiKey).trim());

  async function request(method, path, { query, body } = {}) {
    if (!configured) {
      throw new ChannexError("Channex API key is not configured", {
        status: 503,
        code: "channex_not_configured",
      });
    }

    const url = buildUrl(baseUrl, path, query);
    const init = {
      method,
      headers: {
        "Content-Type": "application/json",
        "user-api-key": apiKey.trim(),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, init);
      } catch (err) {
        if (attempt < maxRetries) {
          await sleep(baseDelayMs * 2 ** attempt);
          continue;
        }
        throw new ChannexError(`Channex request failed: ${err?.message || err}`, {
          status: 502,
          code: "channex_network_error",
        });
      }

      const text = await res.text();
      let payload = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { raw: text };
        }
      }

      if (res.ok) return payload;

      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
        await sleep(retryDelayMs(res, attempt, baseDelayMs));
        continue;
      }

      const parsed = parseErrorBody(payload, res.status);
      throw new ChannexError(parsed.message, {
        status: res.status,
        code: parsed.code,
        details: parsed.details,
      });
    }
  }

  return {
    configured,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    request,
    whoami() {
      return request("GET", "/whoami");
    },
    createGroup(group) {
      return request("POST", "/groups", { body: { group } });
    },
    updateGroup(id, group) {
      return request("PUT", `/groups/${id}`, { body: { group } });
    },
    createProperty(property) {
      return request("POST", "/properties", { body: { property } });
    },
    updateProperty(id, property) {
      return request("PUT", `/properties/${id}`, { body: { property } });
    },
    createRoomType(roomType) {
      return request("POST", "/room_types", { body: { room_type: roomType } });
    },
    updateRoomType(id, roomType) {
      return request("PUT", `/room_types/${id}`, { body: { room_type: roomType } });
    },
    deleteRoomType(id) {
      return request("DELETE", `/room_types/${id}`);
    },
    createRatePlan(ratePlan) {
      return request("POST", "/rate_plans", { body: { rate_plan: ratePlan } });
    },
    updateRatePlan(id, ratePlan) {
      return request("PUT", `/rate_plans/${id}`, { body: { rate_plan: ratePlan } });
    },
    updateAvailability(values) {
      return request("POST", "/availability", { body: { values } });
    },
    updateRestrictions(values) {
      return request("POST", "/restrictions", { body: { values } });
    },
    getBookingRevisionsFeed(query = { "order[inserted_at]": "asc", "pagination[limit]": 100 }) {
      return request("GET", "/booking_revisions/feed", { query });
    },
    getBookingRevision(id) {
      return request("GET", `/booking_revisions/${id}`);
    },
    ackBookingRevision(id) {
      return request("POST", `/booking_revisions/${id}/ack`);
    },
    listChannels(query) {
      return request("GET", "/channels", { query });
    },
    getChannel(id) {
      return request("GET", `/channels/${id}`);
    },
    activateChannel(id) {
      return request("POST", `/channels/${id}/activate`);
    },
    deactivateChannel(id) {
      return request("POST", `/channels/${id}/deactivate`);
    },
    /** One-time token (15 min, single use) that opens the embedded channel screens. */
    createOneTimeToken({ propertyId, groupId, username }) {
      return request("POST", "/auth/one_time_token", {
        body: { one_time_token: { property_id: propertyId, ...(groupId ? { group_id: groupId } : {}), username } },
      });
    },
    deleteRatePlan(id) {
      return request("DELETE", `/rate_plans/${id}`);
    },
    // Per-channel availability rules (close-outs, caps, offsets).
    listAvailabilityRules(query) {
      return request("GET", "/channel_availability_rules", { query });
    },
    createAvailabilityRule(rule) {
      return request("POST", "/channel_availability_rules", { body: { channel_availability_rule: rule } });
    },
    updateAvailabilityRule(id, rule) {
      return request("PUT", `/channel_availability_rules/${id}`, { body: { channel_availability_rule: rule } });
    },
    deleteAvailabilityRule(id) {
      return request("DELETE", `/channel_availability_rules/${id}`);
    },
    // Listing content: photos, facilities, policy, taxes.
    createPhoto(photo) {
      return request("POST", "/photos", { body: { photo } });
    },
    updatePhoto(id, photo) {
      return request("PUT", `/photos/${id}`, { body: { photo } });
    },
    deletePhoto(id) {
      return request("DELETE", `/photos/${id}`);
    },
    listPropertyFacilityOptions() {
      return request("GET", "/property_facilities/options");
    },
    createHotelPolicy(policy) {
      return request("POST", "/hotel_policies", { body: { hotel_policy: policy } });
    },
    updateHotelPolicy(id, policy) {
      return request("PUT", `/hotel_policies/${id}`, { body: { hotel_policy: policy } });
    },
    // Cancellation policies (attached to rate plans by cancellation_policy_id).
    createCancellationPolicy(policy) {
      return request("POST", "/cancellation_policies", { body: { cancellation_policy: policy } });
    },
    updateCancellationPolicy(id, policy) {
      return request("PUT", `/cancellation_policies/${id}`, { body: { cancellation_policy: policy } });
    },
    createTax(tax) {
      return request("POST", "/taxes", { body: { tax } });
    },
    updateTax(id, tax) {
      return request("PUT", `/taxes/${id}`, { body: { tax } });
    },
    deleteTax(id) {
      return request("DELETE", `/taxes/${id}`);
    },
    createTaxSet(taxSet) {
      return request("POST", "/tax_sets", { body: { tax_set: taxSet } });
    },
    updateTaxSet(id, taxSet) {
      return request("PUT", `/tax_sets/${id}`, { body: { tax_set: taxSet } });
    },
    deleteTaxSet(id) {
      return request("DELETE", `/tax_sets/${id}`);
    },
    // What channels currently hold, for reconciliation.
    getAvailability(query) {
      return request("GET", "/availability", { query });
    },
    getRestrictions(query) {
      return request("GET", "/restrictions", { query });
    },
    // Airbnb booking requests, inquiries and alteration requests (live feed).
    listLiveFeed(query) {
      return request("GET", "/live_feed", { query });
    },
    getLiveFeedEvent(id) {
      return request("GET", `/live_feed/${id}`);
    },
    resolveLiveFeedEvent(id, resolution) {
      return request("POST", `/live_feed/${id}/resolve`, { body: { resolution } });
    },
    // Guest messages.
    listMessageThreads(query) {
      return request("GET", "/message_threads", { query });
    },
    getMessageThread(id) {
      return request("GET", `/message_threads/${id}`);
    },
    listThreadMessages(id, query) {
      return request("GET", `/message_threads/${id}/messages`, { query });
    },
    sendThreadMessage(id, text) {
      return request("POST", `/message_threads/${id}/messages`, { body: { message: { message: text } } });
    },
    closeMessageThread(id) {
      return request("POST", `/message_threads/${id}/close`);
    },
    // Reviews.
    listReviews(query) {
      return request("GET", "/reviews", { query });
    },
    getReview(id) {
      return request("GET", `/reviews/${id}`);
    },
    replyToReview(id, text) {
      return request("POST", `/reviews/${id}/reply`, { body: { reply: { reply: text } } });
    },
    sendGuestReview(id, review) {
      return request("POST", `/reviews/${id}/guest_review`, { body: { review } });
    },
    listWebhooks(query) {
      return request("GET", "/webhooks", { query });
    },
    createWebhook(webhook) {
      return request("POST", "/webhooks", { body: { webhook } });
    },
    updateWebhook(id, webhook) {
      return request("PUT", `/webhooks/${id}`, { body: { webhook } });
    },
    listSigningKeys() {
      return request("GET", "/signing_keys");
    },
    createSigningKey(signingKey) {
      return request("POST", "/signing_keys", { body: { signing_key: signingKey } });
    },
  };
}

