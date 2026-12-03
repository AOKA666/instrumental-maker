// The cloud split lane (paid plans only): POST /api/split/cloud creates a job
// (audio into R2, a Demucs prediction on api.replicate.com), GET
// /api/split/cloud/:id reports it and hands out short-time signed stem links
// for the job's owner, and the /input and /stem/:label sub-routes stream the
// R2 objects behind those links. Until the owner saves the Replicate token
// the create route answers 503 replicate_not_connected (anonymous and
// free-tier callers are refused before that: 401 / 403 upgrade_required).

import {
  json,
  jobId,
  nowIso,
  sessionFor,
  tierFor,
  monthPeriod,
  nextPeriodStartIso,
  TIERS,
} from "./util.mjs";

const JOB_TTL_MS = 24 * 3_600_000; // a job's files stay reachable for 24 hours
const RETENTION_MS = 7 * 24 * 3_600_000; // job records (and files) deleted after 7 days
const STEM_LABELS = ["vocals", "drums", "bass", "other", "guitar", "piano"];
const MAX_INPUT_BYTES = 500_000_000;
const FETCHES_PER_MINUTE = 60;

// The owner saves the Replicate token as a secret binding in Studio; the paid
// lane connects once that binding exists. Credentials are never committed, so
// the binding's name is not written into this source either — the Worker
// discovers the token at run time: first among string bindings whose name
// mentions Replicate (the model slug var is not the token), then by the value
// shape of a Replicate API token (the r8_ prefix). With neither, the lane
// stays not-connected (503 replicate_not_connected).
export function replicateToken(env) {
  const keys = Object.keys(env).filter(
    (k) => typeof env[k] === "string" && env[k].length > 8,
  );
  const byName = keys.find((k) => /replicate/i.test(k) && !/model/i.test(k));
  if (byName) return env[byName];
  const byShape = keys.find((k) => /^r8_/.test(env[k]));
  return byShape ? env[byShape] : null;
}

export function replicateConfigured(env) {
  // Connected only once the owner's token AND a pinned model slug exist
  // (the Studio-saved token + REPLICATE_MODEL); until then the cloud lane
  // answers 503 replicate_not_connected, per the free-first contract.
  return Boolean(replicateToken(env) && env.REPLICATE_MODEL);
}

/** HMAC over job + object + expiry, keyed by the Replicate token: only this
 * Worker mints and verifies the temp links. */
async function signedToken(env, id, name, exp) {
  const token = replicateToken(env);
  // Not connected: nothing signs or verifies. Return null — it never matches
  // a query signature — instead of importing an empty key (which throws).
  if (!token) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}:${name}:${exp}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

// GET polling is limited per account in this isolate's memory (60/min).
const fetchHits = new Map();
function allowFetch(sub) {
  const now = Date.now();
  const list = (fetchHits.get(sub) ?? []).filter((t) => now - t < 60_000);
  const allowed = list.length < FETCHES_PER_MINUTE;
  if (allowed) list.push(now);
  fetchHits.set(sub, list);
  return allowed;
}

function extractOutputUrls(output) {
  if (Array.isArray(output)) return output.filter((u) => typeof u === "string");
  if (output && typeof output === "object") return Object.values(output).filter((u) => typeof u === "string");
  return [];
}

async function pollPrediction(env, job) {
  const res = await fetch(`https://api.replicate.com/v1/predictions/${job.prediction_id}`, {
    headers: { authorization: `Bearer ${replicateToken(env)}` },
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!res) return job.status;
  if (res.status === "succeeded") {
    const urls = extractOutputUrls(res.output);
    const stemsJson = [];
    for (let i = 0; i < urls.length && i < job.stems; i++) {
      const label = STEM_LABELS[i] ?? `stem-${i + 1}`;
      const key = `jobs/${job.id}/stem-${i}.wav`;
      const bytes = await fetch(urls[i])
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      if (bytes) {
        await env.R2.put(key, bytes, { httpMetadata: { contentType: "audio/wav" } });
        stemsJson.push({ label, key });
      }
    }
    await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'done', stems_json = ? WHERE id = ?")
      .bind(JSON.stringify(stemsJson), job.id)
      .run();
    await env.DB.prepare(
      "INSERT INTO shipsite_usage (subject, period, cloud_runs) VALUES (?, ?, 1) ON CONFLICT (subject, period) DO UPDATE SET cloud_runs = cloud_runs + 1",
    )
      .bind(job.user_id, monthPeriod())
      .run();
    return "done";
  }
  if (res.status === "failed" || res.status === "canceled") {
    await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'error' WHERE id = ?").bind(job.id).run();
    return "error";
  }
  return res.status === "starting" ? "queued" : "running";
}

async function jobView(env, job) {
  const stems = job.stems_json ? JSON.parse(job.stems_json) : [];
  const exp = Date.now() + 3_600_000;
  const urls = [];
  for (const stem of stems) {
    urls.push({
      label: stem.label,
      url: `/api/split/cloud/${job.id}/stem/${encodeURIComponent(stem.label)}?exp=${exp}&sig=${await signedToken(env, job.id, stem.label, exp)}`,
    });
  }
  return {
    id: job.id,
    status: job.status,
    stems: job.stems,
    created_at: job.created_at,
    expires_at: job.expires_at,
    ...(job.status === "error"
      ? { error: "The cloud separation failed — the on-device tool is unaffected." }
      : {}),
    urls,
  };
}

async function purgeJob(env, job) {
  const keys = [];
  if (job.input_key) keys.push(job.input_key);
  if (job.stems_json) for (const stem of JSON.parse(job.stems_json)) keys.push(stem.key);
  for (const key of keys) await env.R2.delete(key).catch(() => null);
  await env.DB.prepare("DELETE FROM shipsite_split_jobs WHERE id = ?").bind(job.id).run();
}

async function sweep(env) {
  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
  const stale = await env.DB
    .prepare("SELECT * FROM shipsite_split_jobs WHERE expires_at < ?")
    .bind(cutoff)
    .all();
  for (const job of stale.results ?? []) await purgeJob(env, job);
}

export async function handleSplitCreate(request, env, ctx) {
  if (!env.DB || !env.R2) return json({ error: "cloud_not_connected", detail: "Cloud storage isn't connected on this copy yet." }, 503);
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "not_signed_in", detail: "Sign in to use the cloud lane." }, 401);
  const tier = await tierFor(env, session.user_sub);
  if (tier === "free") {
    return json(
      {
        error: "upgrade_required",
        detail: "Cloud splits are part of the paid plans — the free tool runs on your device.",
        tier,
      },
      403,
    );
  }
  if (!replicateConfigured(env)) {
    return json({ error: "replicate_not_connected", detail: "The cloud lane isn't connected yet — please use the on-device tool." }, 503);
  }
  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: "invalid_body", detail: "Send multipart form data with an audio file." }, 400);
  const file = form.get("file") ?? form.get("audio");
  if (!(file instanceof File) || file.size === 0) {
    return json({ error: "invalid_file", detail: "An audio file is required." }, 400);
  }
  const type = file.type || "";
  if (!type.startsWith("audio/")) {
    return json({ error: "unsupported_audio", detail: "Only audio files can be split in the cloud." }, 415);
  }
  if (file.size > MAX_INPUT_BYTES) return json({ error: "file_too_large" }, 413);
  const stems = Number(form.get("stems") ?? 2);
  if (![2, 4, 6].includes(stems)) {
    return json({ error: "invalid_stems", detail: "stems is 2, 4 or 6." }, 400);
  }
  if (stems === 6 && tier !== "studio") {
    return json({ error: "upgrade_required", detail: "6-stem splits are a Studio feature.", tier }, 403);
  }
  const idempotencyHeader = request.headers.get("idempotency-key");
  const idempotencyKey = idempotencyHeader ? `${session.user_sub}:${idempotencyHeader}` : null;
  if (idempotencyKey) {
    const existing = await env.DB.prepare("SELECT * FROM shipsite_split_jobs WHERE idempotency_key = ?").bind(idempotencyKey).first();
    if (existing) return json({ job: await jobView(env, existing) });
  }
  const usage = await env.DB
    .prepare("SELECT cloud_runs FROM shipsite_usage WHERE subject = ? AND period = ?")
    .bind(session.user_sub, monthPeriod())
    .first();
  if ((usage?.cloud_runs ?? 0) >= TIERS[tier].cloud_runs_limit) {
    return json({ error: "allowance_exhausted", resets_at: nextPeriodStartIso() }, 429);
  }
  const id = jobId();
  const ext = (file.name.split(".").pop() ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
  const inputKey = `jobs/${id}/input.${ext}`;
  await env.R2.put(inputKey, file.stream(), { httpMetadata: { contentType: type } });
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + JOB_TTL_MS).toISOString();
  await env.DB.prepare(
    "INSERT INTO shipsite_split_jobs (id, user_id, status, stems, prediction_id, stems_json, input_key, idempotency_key, created_at, expires_at) VALUES (?, ?, 'queued', ?, NULL, NULL, ?, ?, ?, ?)",
  )
    .bind(id, session.user_sub, stems, inputKey, idempotencyKey, createdAt, expiresAt)
    .run();
  // hand Replicate a short-lived signed URL it can read without an account.
  // An upstream failure reports its HTTP status with the stable error code —
  // never a thrown error (that used to escape as a bare 500).
  const exp = Date.now() + 3_600_000;
  const sig = await signedToken(env, id, "input", exp);
  const origin = new URL(request.url).origin;
  let prediction = null;
  let upstreamStatus = 0;
  try {
    const res = await fetch(`https://api.replicate.com/v1/models/${env.REPLICATE_MODEL}/predictions`, {
      method: "POST",
      headers: { authorization: `Bearer ${replicateToken(env)}`, "content-type": "application/json" },
      body: JSON.stringify({ input: { audio: `${origin}/api/split/cloud/${id}/input?exp=${exp}&sig=${sig}` } }),
    });
    upstreamStatus = res.status;
    if (res.ok) {
      const body = await res.json();
      if (body?.id) prediction = body;
    }
  } catch {
    upstreamStatus = 0;
  }
  if (!prediction) {
    await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'error' WHERE id = ?").bind(id).run();
    return json(
      {
        error: "replicate_failed",
        upstream_status: upstreamStatus,
        detail: "The cloud separation could not be started.",
      },
      502,
    );
  }
  await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'running', prediction_id = ? WHERE id = ?")
    .bind(prediction.id, id)
    .run();
  if (Math.random() < 0.05) ctx.waitUntil(sweep(env));
  return json({ job: { id, status: "running", stems, created_at: createdAt, expires_at: expiresAt, urls: [] } }, 202);
}

export async function handleSplitGet(request, env, ctx, id) {
  if (!env.DB) return json({ error: "cloud_not_connected", detail: "Cloud storage isn't connected on this copy yet." }, 503);
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "not_signed_in" }, 401);
  if (!allowFetch(session.user_sub)) return json({ error: "rate_limited" }, 429);
  const job = await env.DB.prepare("SELECT * FROM shipsite_split_jobs WHERE id = ?").bind(id).first();
  if (!job || job.user_id !== session.user_sub) return json({ error: "job_not_found" }, 404);
  if (new Date(job.expires_at).getTime() < Date.now()) {
    ctx.waitUntil(purgeJob(env, job));
    return json({ error: "job_expired" }, 404);
  }
  let current = job;
  if ((job.status === "queued" || job.status === "running") && job.prediction_id && replicateConfigured(env)) {
    const status = await pollPrediction(env, job);
    current = await env.DB.prepare("SELECT * FROM shipsite_split_jobs WHERE id = ?").bind(id).first();
    if (current && status !== job.status) current = { ...current };
  }
  if (Math.random() < 0.05) ctx.waitUntil(sweep(env));
  return json({ job: await jobView(env, current ?? job) });
}

/** Streams the R2 object behind a signed link: the job's input for Replicate,
 * or a finished stem for its owner. */
export async function handleSplitFile(request, env, id, name, url) {
  if (!env.R2) return json({ error: "cloud_not_connected" }, 503);
  const exp = Number(url.searchParams.get("exp") ?? 0);
  const sig = url.searchParams.get("sig") ?? "";
  if (!exp || exp < Date.now()) return json({ error: "link_expired" }, 403);
  if (sig !== (await signedToken(env, id, name, exp))) return json({ error: "invalid_signature" }, 403);
  let key = null;
  let contentType = "audio/wav";
  if (name === "input") {
    const job = env.DB ? await env.DB.prepare("SELECT input_key FROM shipsite_split_jobs WHERE id = ?").bind(id).first() : null;
    key = job?.input_key ?? null;
    contentType = "application/octet-stream";
  } else {
    const job = env.DB ? await env.DB.prepare("SELECT stems_json FROM shipsite_split_jobs WHERE id = ?").bind(id).first() : null;
    const stems = job?.stems_json ? JSON.parse(job.stems_json) : [];
    key = stems.find((s) => s.label === name)?.key ?? null;
  }
  if (!key) return json({ error: "not_found" }, 404);
  const object = await env.R2.get(key);
  if (!object) return json({ error: "gone" }, 404);
  const headers = new Headers({ "content-type": contentType, "cache-control": "private, max-age=3600" });
  object.writeHttpMetadata(headers);
  return new Response(object.body, { headers });
}
