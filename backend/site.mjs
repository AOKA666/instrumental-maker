// POST /api/_site/contact — the contact form: validated, rate-limited, kept in
// D1 (the owner reads the inbox from the database; no mail provider is
// connected).
// POST /api/_site/events — analytics events from lib/track.ts: validated,
// rate-limited, kept in D1 for 90 days.

import { json, readJson, nowIso, eventId, messageId, visitorKey } from "./util.mjs";

const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONTACT_PER_HOUR = 5;
const EVENTS_PER_MINUTE = 240;

export async function handleContact(request, env) {
  if (!env.DB) {
    return json({ error: "contact_not_connected", detail: "The contact inbox isn't connected on this copy yet." }, 503);
  }
  const body = await readJson(request);
  if (typeof body !== "object" || body === null) {
    return json({ error: "invalid_body", detail: "Send a JSON object with email and message." }, 400);
  }
  const email = String(body.email ?? "").trim();
  const message = String(body.message ?? "").trim();
  const name = String(body.name ?? "").trim().slice(0, 120);
  const topic = String(body.topic ?? "").trim().slice(0, 120);
  const path = String(body.path ?? "/contact/").trim().slice(0, 512) || "/contact/";
  if (!EMAIL.test(email) || email.length > 254) {
    return json({ error: "invalid_email", detail: "A valid email address is required." }, 400);
  }
  if (!message || message.length > 4000) {
    return json({ error: "invalid_message", detail: "A message between 1 and 4000 characters is required." }, 400);
  }
  const visitor = await visitorKey(request);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const recent = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE ip_hash = ? AND created_at > ?")
    .bind(visitor, hourAgo)
    .first();
  if ((recent?.n ?? 0) >= CONTACT_PER_HOUR) {
    return json({ error: "rate_limited", detail: "Too many messages right now — please try again later." }, 429);
  }
  // One row in the inbox's contract shape: path is where the form was sent
  // from, payload is the JSON the owner's inbox reads, and the site's own
  // columns stay beside them.
  const payload = JSON.stringify({ name, email, message });
  const createdAt = nowIso();
  await env.DB
    .prepare(
      "INSERT INTO shipsite_contact_messages (id, path, payload, name, email, topic, message, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(messageId(), path, payload, name, email, topic, message, visitor, createdAt)
    .run();
  return json({ ok: true });
}

export async function handleEvents(request, env, ctx) {
  if (!env.DB) {
    return json({ error: "events_not_connected", detail: "Event storage isn't connected on this copy yet." }, 503);
  }
  const body = await readJson(request, 20_000);
  if (typeof body !== "object" || body === null) {
    return json({ error: "invalid_body", detail: "Send a JSON object (or array of objects) with name, path and props." }, 400);
  }
  // lib/track.ts posts one {name, path, props} object per sendBeacon; a batch
  // array of the same objects is accepted too.
  const incoming = Array.isArray(body) ? body : [body];
  if (incoming.length === 0 || incoming.length > 20) {
    return json({ error: "invalid_body", detail: "Send 1-20 events." }, 400);
  }
  const events = [];
  for (const item of incoming) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return json({ error: "invalid_body", detail: "Each event is an object with name, path and props." }, 400);
    }
    const name = typeof item.name === "string" ? item.name : "";
    if (name === "trial_task") {
      // Server-only measurement: settleTrialTask writes it from the Worker's
      // own evidence; a browser may never supply this row.
      return json({ error: "reserved_name", detail: "This event name is written by the server only." }, 403);
    }
    if (!EVENT_NAME.test(name)) {
      return json({ error: "invalid_name", detail: "Event names are snake_case, 2-40 characters." }, 400);
    }
    const path = typeof item.path === "string" ? item.path.slice(0, 512) : "/";
    let props = item.props;
    if (props === undefined || props === null) props = {};
    if (typeof props !== "object" || Array.isArray(props)) {
      return json({ error: "invalid_props", detail: "props must be a JSON object." }, 400);
    }
    events.push({ name, path, props: JSON.stringify(props).slice(0, 2000) });
  }
  const visitor = await visitorKey(request);
  const minuteAgo = new Date(Date.now() - 60_000).toISOString();
  const recent = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM shipsite_events WHERE visitor = ? AND occurred_at > ?")
    .bind(visitor, minuteAgo)
    .first();
  if ((recent?.n ?? 0) + events.length > EVENTS_PER_MINUTE) {
    return json({ error: "rate_limited", detail: "Too many events right now." }, 429);
  }
  await env.DB.batch(
    events.map((e) =>
      env.DB
        .prepare("INSERT INTO shipsite_events (id, name, path, props, visitor, occurred_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(eventId(), e.name, e.path, e.props, visitor, nowIso())
    )
  );
  // retention: rows older than 90 days are deleted (pruned occasionally)
  if (Math.random() < 0.05) {
    const cutoff = new Date(Date.now() - 90 * 24 * 3_600_000).toISOString();
    // trial_task rows are the server's continuous measurement record — their
    // covered_from depends on the earliest row surviving, so only browser
    // analytics names take the 90-day prune.
    ctx.waitUntil(env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at < ? AND name != 'trial_task'").bind(cutoff).run());
  }
  return json({ ok: true });
}
