import compression from "compression";
import cors from "cors";
import express from "express";

import { config, corsOriginList } from "./config.js";
import { EmailDeliveryError, createMailer, createSmsSender, createWhatsAppSender } from "./messaging.js";
import { requireUser, orgScope } from "./middleware/auth.js";
import { accountRouter } from "./routes/account.js";
import { adminRouter, isPlatformAdmin } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { invitesRouter, orgsRouter } from "./routes/orgs.js";
import { bookingsRouter } from "./routes/bookings.js";
import { calendarRouter } from "./routes/calendar.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { expensesRouter } from "./routes/expenses.js";
import { messagesRouter } from "./routes/messages.js";
import { propertiesRouter } from "./routes/properties.js";
import { auditTrail } from "./audit.js";
import { requireFeature, requireWritable, requirePaid } from "./billing/subscription.js";
import { billingRouter } from "./routes/billing.js";
import { createChannexClient } from "./channex/client.js";
import { channexRouter, channexWebhookRouter } from "./channex/routes.js";
import { createAriOutbox } from "./channex/service.js";
import { channelsRouter, icalExportRouter } from "./routes/channels.js";
import { notificationsRouter } from "./routes/notifications.js";
import { publicRouter } from "./routes/public.js";
import { tripsRouter } from "./routes/trips.js";
import { settingsRouter } from "./routes/settings.js";
import { publicUser } from "./security.js";
import { uploadsDir } from "./uploads.js";
import { membershipsFor } from "./session.js";

/**
 * @param db store from createDb/createMongoDb
 * @param services optional overrides (tests pass fake mailer/sms)
 */
export function createApp(db, services = {}) {
  const mailer = services.mailer ?? createMailer();
  const sms = services.sms ?? createSmsSender();
  const whatsapp = services.whatsapp ?? createWhatsAppSender(undefined, services.fetch ?? fetch);
  const channex = services.channex ?? createChannexClient({ fetchImpl: services.fetch ?? fetch });
  const channexOutbox = services.channexOutbox ?? createAriOutbox(db, channex, { services: { mailer, sms, whatsapp }, ...services.channexOutboxOptions });
  // Shared with modules that send notifications / call gateways (tests inject fakes).
  const svc = { mailer, sms, whatsapp, fetch: services.fetch, channex, channexOutbox, channexWebhookSecret: services.channexWebhookSecret };

  const app = express();
  // gzip responses over 1 KB: calendar, bookings and search JSON shrink several times.
  app.use(compression({ threshold: 1024 }));
  app.set("trust proxy", config.trustProxy);
  app.use(cors({ origin: corsOriginList(), allowedHeaders: ["Content-Type", "Authorization", "X-Org-Id"] }));
  // Profile photos arrive as base64 JSON (up to 5 MB); everything else is small.
  app.use("/api/account/avatar", express.json({ limit: "8mb" }));
  app.use("/api/expenses/attachments", express.json({ limit: "8mb" }));
  app.use("/api/settings/organization/logo", express.json({ limit: "8mb" }));
  app.use(/^\/api\/properties\/\d+\/photos$/, express.json({ limit: "8mb" }));
  // Razorpay and Channex webhooks are verified against the raw body.
  app.use("/api/public/payments/razorpay", express.raw({ type: "*/*", limit: "1mb" }));
  app.use("/api/public/webhooks/channex", express.raw({ type: "application/json", limit: "1mb" }));
  app.use(express.json({ limit: "100kb" }));
  // Uploaded photos (unguessable file names), cached for a day.
  app.use("/media", express.static(uploadsDir, { maxAge: "1d", fallthrough: false, index: false }));

  app.get("/api/health", async (_req, res, next) => {
    try {
      await db.ping?.();
      return res.json({
        status: "ok",
        app: config.appName,
        db: db.kind || "json",
        email: mailer.configured ? "smtp" : "console",
        sms: sms.configured ? "provider" : "console",
        whatsapp: whatsapp.configured ? "cloud_api" : "console",
      });
    } catch (err) {
      return next(err);
    }
  });

  app.use("/api/auth", authRouter(db, { mailer, sms }));
  app.get("/api/auth/me", requireUser(db), async (req, res, next) => {
    try {
      return res.json({ ...publicUser(req.user), is_platform_admin: isPlatformAdmin(req.user), memberships: await membershipsFor(db, req.user.id) });
    } catch (err) {
      return next(err);
    }
  });
  app.use("/api/account", requireUser(db), accountRouter(db, { mailer, sms }));
  app.use("/api/orgs", requireUser(db), orgsRouter(db, { mailer }));
  app.use("/api/invites", requireUser(db), invitesRouter(db));
  // Platform admin (Bleiben staff): hosts, users, subscriptions, pricing.
  app.use("/api/admin", requireUser(db), adminRouter(db));
  // A guest's own stays ("Trips"), across every host.
  app.use("/api/trips", requireUser(db), tripsRouter(db));

  // Public: guest booking page + checkout, Channex webhook, and iCal export links.
  app.use("/api/public/webhooks/channex", channexWebhookRouter(db, svc));
  app.use("/api/public", publicRouter(db, svc));
  app.use("/api/ical", icalExportRouter(db));

  // Org-scoped module routes: permission check → subscription read-only guard → activity log.
  // The platform superadmin manages Bleiben from /admin and can't act as a host.
  const notPlatformAdmin = (req, res, next) =>
    isPlatformAdmin(req.user) ? res.status(403).json({ code: "platform_admin", detail: "The admin account can't use host features. Use the admin panel." }) : next();
  const mod = (path, perms, router, ...extra) =>
    app.use(path, requireUser(db), notPlatformAdmin, orgScope(db, perms), ...extra, auditTrail(db), router);
  const writable = requireWritable(db);
  // Until the host pays, only Properties (and Billing) can change anything.
  const paid = requirePaid(db);
  mod("/api/properties", { read: "properties.read", write: "properties.write" }, propertiesRouter(db, svc), writable);
  mod("/api/calendar", { read: "calendar.read", write: "calendar.write" }, calendarRouter(db, svc), paid, writable);
  mod("/api/bookings", { read: "bookings.read", write: "bookings.write" }, bookingsRouter(db, svc), paid, writable);
  mod("/api/expenses", { read: "expenses.read", write: "expenses.write" }, expensesRouter(db), requireFeature(db, "expenses"), paid, writable);
  mod("/api/dashboard", { read: "dashboard.read", write: "dashboard.read" }, dashboardRouter(db));
  mod("/api/messages", { read: "messages.read", write: "messages.write" }, messagesRouter(db), requireFeature(db, "inbox"), paid, writable);
  mod("/api/channels/channex", { read: "channels.read", write: "channels.write" }, channexRouter(db, svc), paid, writable);
  mod("/api/channels", { read: "channels.read", write: "channels.write" }, channelsRouter(db, svc), paid, writable);
  mod("/api/notifications", { read: "notifications.read", write: "notifications.read" }, notificationsRouter(db));
  mod("/api/settings", { read: "org.read", write: "org.read" }, settingsRouter(db, svc), paid, writable);
  mod("/api/billing", { read: "org.read", write: "org.read" }, billingRouter(db, svc));

  app.use((err, _req, res, _next) => {
    if (err instanceof EmailDeliveryError) {
      return res.status(502).json({ detail: err.message });
    }
    console.error(err);
    res.status(500).json({ detail: config.isProduction ? "Server error" : err.message || "Server error" });
  });

  return app;
}
