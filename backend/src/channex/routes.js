import { Router } from "express";

import { createCatalogController } from "./catalog.js";
import { createChannexController } from "./controller.js";

/**
 * Org-scoped Channex routes (mounted at `/api/channels/channex`).
 */
export function channexRouter(db, services = {}) {
  const router = Router();
  const ctrl = createChannexController(db, services);
  const cat = createCatalogController(db, services);

  router.get("/status", ctrl.getStatus);
  // Properties and Rooms & rates (room types, rate plans, cancellation policies, tax sets)
  router.get("/catalog/properties", cat.listCatalogProperties);
  router.put("/catalog/properties/:propertyId", cat.saveCatalogProperty);
  router.get("/catalog/room-types", cat.listRoomTypes);
  router.post("/catalog/room-types", cat.createRoomType);
  router.put("/catalog/room-types/:roomId", cat.updateRoomType);
  router.delete("/catalog/room-types/:roomId", cat.removeRoomType);
  router.post("/catalog/rate-plans", cat.createRatePlan);
  router.put("/catalog/rate-plans/:planId", cat.updateRatePlan);
  router.delete("/catalog/rate-plans/:planId", cat.removeRatePlan);
  router.get("/catalog/policies", cat.listPolicies);
  router.post("/catalog/cancellation-policies", cat.savePolicy);
  router.put("/catalog/cancellation-policies/:policyId", cat.savePolicy);
  router.post("/catalog/tax-sets", cat.saveTaxSet);
  router.put("/catalog/tax-sets/:taxSetId", cat.saveTaxSet);
  router.post("/properties/:propertyId/sync", ctrl.syncProperty);
  router.post("/properties/:propertyId/sync-all", ctrl.syncAll);
  router.get("/outbox", ctrl.listOutbox);
  router.post("/outbox/flush", ctrl.flushOutbox);
  router.post("/bookings/pull", ctrl.pullBookings);
  router.post("/webhooks/setup", ctrl.setupWebhook);

  // Channel Manager tabs
  router.get("/overview", ctrl.overview);
  router.get("/dashboard", ctrl.dashboard);
  router.get("/properties", ctrl.listProperties);
  router.get("/channels", ctrl.listChannels);
  router.post("/channels/:channelId/activate", ctrl.setChannelActive(true));
  router.post("/channels/:channelId/deactivate", ctrl.setChannelActive(false));
  router.post("/connect-session", ctrl.connectSession);
  router.get("/mapping", ctrl.mapping);
  router.get("/rooms-rates", ctrl.roomsRates);
  router.get("/inventory", ctrl.inventory);
  router.post("/rooms/:roomId/resend", ctrl.resendRoom);
  router.post("/properties/:propertyId/full-sync", ctrl.fullSync);
  router.get("/bookings", ctrl.channelBookings);
  router.get("/analytics", ctrl.analytics);
  router.get("/alert-settings", ctrl.alertSettings);
  router.patch("/alert-settings", ctrl.saveAlertSettings);
  router.get("/digest-preview", ctrl.digestPreview);
  router.get("/requests", ctrl.listRequests);
  router.post("/requests/:eventId/resolve", ctrl.resolveRequest);
  router.get("/threads", ctrl.listThreads);
  router.get("/threads/:threadId/messages", ctrl.threadMessages);
  router.post("/threads/:threadId/messages", ctrl.replyToThread);
  router.post("/threads/:threadId/close", ctrl.closeThread);
  router.get("/reviews", ctrl.listReviews);
  router.post("/reviews/:reviewId/reply", ctrl.replyToReview);
  router.post("/reviews/:reviewId/guest-review", ctrl.reviewGuest);
  router.get("/rules", ctrl.listRules);
  router.post("/rules", ctrl.saveRule);
  router.put("/rules/:ruleId", ctrl.saveRule);
  router.delete("/rules/:ruleId", ctrl.deleteRule);
  router.get("/content", ctrl.content);
  router.put("/content/taxes", ctrl.saveTaxes);
  router.post("/content/push", ctrl.pushContent);
  router.get("/reconcile", ctrl.getReconcile);
  router.post("/reconcile", ctrl.runReconcile);
  router.post("/reconcile/fix", ctrl.fixReconcile);
  router.get("/sync-log", ctrl.syncLog);
  router.post("/outbox/:jobId/retry", ctrl.retryJob);
  router.post("/alerts/:alertId/resolve", ctrl.resolveAlert);

  return router;
}

/**
 * Public Channex webhook receiver (mounted with `express.raw` at `/api/public/webhooks/channex`).
 */
export function channexWebhookRouter(db, services = {}) {
  const router = Router();
  const ctrl = createChannexController(db, services);

  router.post("/", ctrl.receiveWebhook);

  return router;
}

