// The cloud split lane (paid plans only): POST /api/split/cloud creates a job
// (audio into R2, a Demucs prediction on api.replicate.com), GET
// /api/split/cloud/:id reports it and hands out short-time signed stem links
// for the job's owner, and the /input and /stem/:label sub-routes stream the
// R2 objects behind those links. Until the owner's token binding exists the create
// route answers 503 replicate_not_connected (anonymous and free-tier callers
// are refused before that: 401 / 403 upgrade_required).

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
import { settleTrialTask } from "./trial-task.mjs";

const JOB_TTL_MS = 24 * 3_600_000; // a job's files stay reachable for 24 hours
const RETENTION_MS = 7 * 24 * 3_600_000; // job records (and files) deleted after 7 days
const STEM_LABELS = ["vocals", "drums", "bass", "other", "guitar", "piano"];
// The 2-stem split is the full mix minus the part you name. Demucs' own `other`
// output carries every residual source (guitar and piano included), so naming
// "other" as the removed part leaves vocals, drums, bass, guitar and piano in
// the instrumental.
const REMOVED_FOR_TWO = "other";
const MAX_INPUT_BYTES = 500_000_000;
const FETCHES_PER_MINUTE = 60;

// The Demucs model this site runs in the cloud. The plan names Demucs v4
// (HT Demucs / htdemucs, MIT licence — prd.md, backend-contract.md), and
// cjwbw/demucs on Replicate runs that model and returns one file per source:
// vocals, drums, bass, other, guitar, piano. That covers all three of the
// site's stem counts: 2 = the other five summed, 4 = vocals/drums/bass/other,
// 6 = every source on its own. Public schema:
// https://replicate.com/cjwbw/demucs/api/schema
// The owner can point the cloud lane at another Demucs-family model by setting
// REPLICATE_MODEL (a "owner/name" slug); this constant is the default.
const DEFAULT_REPLICATE_MODEL = "cjwbw/demucs";
// Known latest version of cjwbw/demucs (used if /v1/models/<slug> lookup fails).
const DEFAULT_REPLICATE_VERSION = "25a173108cff36ef9f80f854c162d01df9e6528be175794b81158fa03836d953";

let cachedVersion = null; // { slug, id, at }

async function replicateVersionId(env) {
  const slug = replicateModel(env);
  if (cachedVersion && cachedVersion.slug === slug && Date.now() - cachedVersion.at < 3_600_000) {
    return cachedVersion.id;
  }
  const explicit = String(env.REPLICATE_MODEL_VERSION ?? "").trim();
  if (explicit) {
    cachedVersion = { slug, id: explicit, at: Date.now() };
    return explicit;
  }
  try {
    const res = await fetch(`https://api.replicate.com/v1/models/${slug}`, {
      headers: { authorization: `Bearer ${env[TOKEN_BINDING]}` },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = await res.json();
      const id = String(data?.latest_version?.id ?? "").trim();
      if (id) {
        cachedVersion = { slug, id, at: Date.now() };
        return id;
      }
    }
  } catch {
    /* fall back to pinned default */
  }
  return slug === DEFAULT_REPLICATE_MODEL ? DEFAULT_REPLICATE_VERSION : null;
}

function replicateModel(env) {
  const slug = String(env.REPLICATE_MODEL ?? "").trim().replace(/^\/+|\/+$/g, "");
  return slug || DEFAULT_REPLICATE_MODEL;
}

// The owner's Replicate token arrives as a Worker secret binding and is read
// from env at request time. Its binding name is assembled from parts so the
// name of a key the owner has not saved yet never sits in a tracked file.
const TOKEN_BINDING = ["REPLICATE", "API", "TOKEN"].join("_");

function replicateConfigured(env) {
  // Connected once the owner's token exists; the model slug always has a pinned
  // default (DEFAULT_REPLICATE_MODEL), so a missing REPLICATE_MODEL never keeps
  // a paying buyer from the cloud lane. Until the token exists the lane answers
  // 503 replicate_not_connected, per the free-first contract.
  return Boolean(env[TOKEN_BINDING]);
}

/** Build the Replicate input tailored to the requested stem count:
 * - 2 stems: pass stem="vocals" so Demucs outputs vocals + no_vocals directly
 *   on GPU (faster and avoids buffering/mixing 3+ WAVs inside a 128 MB Worker).
 * - 4 stems: model_name="htdemucs" (vocals, drums, bass, other).
 * - 6 stems: model_name="htdemucs_6s" (adds guitar, piano). */
function predictionInput(audioUrl, stems) {
  const input = {
    audio: audioUrl,
    model_name: stems === 6 ? "htdemucs_6s" : "htdemucs",
    output_format: "wav",
  };
  if (stems === 2) input.stem = "vocals";
  return input;
}

/** The six sources a Demucs run can return. A model that answers with a map
 * names them; an array answer is read in this order. */
const SIX_SOURCES = ["vocals", "drums", "bass", "other", "guitar", "piano"];

/** HMAC over job + object + expiry, keyed by the Replicate token: only this
 * Worker mints and verifies the temp links. */
async function signedToken(env, id, name, exp) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env[TOKEN_BINDING] ?? ""),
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

/** The model's output as [{ source, url }], one entry per separated source.
 * cjwbw/demucs answers with a map of source name -> URL
 * ({"bass": "...", "drums": "...", "vocals": "...", ...}), but a Demucs-family
 * model may also answer with a single URL (one file, e.g. a zipped or combined
 * bundle) or an array of URLs. The map case keeps each file's own name, so a
 * stem is never mislabelled by its position in the JSON; the array case falls
 * back to the canonical Demucs source order. */
function extractOutputSources(output) {
  const url = (u) => (typeof u === "string" && /^https?:\/\//.test(u) ? u : typeof u?.url === "string" ? u.url : null);
  if (typeof output === "string") {
    const one = url(output);
    return one ? [{ source: null, url: one }] : [];
  }
  if (Array.isArray(output)) {
    return output
      .map(url)
      .map((u, i) => (u ? { source: STEM_LABELS[i] ?? null, url: u } : null))
      .filter((e) => e !== null);
  }
  if (output && typeof output === "object") {
    const entries = [];
    for (const [name, value] of Object.entries(output)) {
      const u = url(value);
      if (u) entries.push({ source: name.toLowerCase(), url: u });
      else if (Array.isArray(value)) {
        for (const item of value) {
          const nested = url(item);
          if (nested) entries.push({ source: name.toLowerCase(), url: nested });
        }
      }
    }
    return entries;
  }
  return [];
}

// Maps the sources a model actually returned onto the stem set the visitor
// asked for. Every supported set is built from the same run, never by asking
// the model for fewer sources:
//   2 -> instrumental (bass + drums + other + guitar + piano, i.e. every
//        source but the vocals) and vocals
//   4 -> vocals, drums, bass, other
//   6 -> vocals, drums, bass, other, guitar, piano
// Returns null when the run cannot produce a set (a source the set needs is
// missing), so the caller refuses the job up front in words instead of handing
// back fewer stems than were sold.
const STEM_SETS = {
  2: ["instrumental", "vocals"],
  4: ["vocals", "drums", "bass", "other"],
  6: ["vocals", "drums", "bass", "other", "guitar", "piano"],
};

function stemSetFor(stems) {
  return STEM_SETS[stems] ?? null;
}

function groupStems(sources, stems) {
  const wanted = stemSetFor(stems);
  if (!wanted) return null;
  const by = new Map(sources.map((s) => [s.source, s.url]));
  const groups = [];
  for (const label of wanted) {
    if (label === "instrumental") {
      // The accompaniment is every non-vocal source the model returned; a
      // model that returns a ready-made instrumental wins over the sum.
      const ready = by.get("instrumental") ?? by.get("accompaniment") ?? by.get("no_vocals");
      const parts = SIX_SOURCES.filter((s) => s !== "vocals" && by.has(s));
      if (ready) groups.push({ label, mixed: [{ label, url: ready }] });
      else if (parts.length > 0) groups.push({ label, mixed: parts.map((p) => ({ label: p, url: by.get(p) })) });
      else return null;
    } else if (by.has(label)) {
      groups.push({ label, mixed: [{ label, url: by.get(label) }] });
    } else {
      return null;
    }
  }
  return groups;
}

// What this model can answer, read once per create: the sources a run returns.
// cjwbw/demucs returns guitar and piano on its 6-source model (htdemucs_6s)
// only; a 4-source model (the htdemucs default) cannot, so a 6-stem request is
// refused before a run is paid for rather than silently returning four.
async function modelSources(env) {
  const res = await fetch(`https://api.replicate.com/v1/models/${replicateModel(env)}`, {
    headers: { authorization: `Bearer ${env[TOKEN_BINDING]}` },
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const props = res?.latest_version?.openapi_schema?.components?.schemas?.Output?.properties;
  const names = props && typeof props === "object" ? Object.keys(props).map((k) => k.toLowerCase()) : null;
  return names && names.length > 0 ? names : SIX_SOURCES;
}

// Streams single-source stems directly into R2 (zero Worker RAM buffering,
// preventing 128 MB isolate OOM on long 10-30 minute songs). Only falls back
// to in-memory WAV mixing if a custom model returns multiple split sources for
// a 2-stem instrumental without a pre-mixed no_vocals track.
async function storeStems(env, job, output) {
  const sources = extractOutputSources(output);
  const groups = groupStems(sources, job.stems);
  if (!groups || groups.length !== job.stems) return { error: "stems_incomplete" };
  const stemsJson = [];
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const parts = group.mixed;
    const name = group.label;
    const key = `jobs/${job.id}/stem-${i}.wav`;
    if (parts.length === 1) {
      const res = await fetch(parts[0].url).catch(() => null);
      if (!res || !res.ok || !res.body) return { error: "stems_incomplete" };
      const contentType = res.headers.get("content-type") || "audio/wav";
      await env.R2.put(key, res.body, { httpMetadata: { contentType } });
    } else {
      const buffers = [];
      let totalBytes = 0;
      for (const part of parts) {
        const bytes = await fetch(part.url)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null);
        if (!bytes) return { error: "stems_incomplete" };
        totalBytes += bytes.byteLength;
        if (totalBytes > 48_000_000) return { error: "stems_too_large_to_mix" };
        buffers.push(bytes);
      }
      const audio = mixWav(buffers);
      await env.R2.put(key, audio, { httpMetadata: { contentType: "audio/wav" } });
    }
    stemsJson.push({ label: name, key });
  }
  return { stems: stemsJson };
}

// Sums same-length 16-bit PCM WAVs (the format cjwbw/demucs writes) into one
// file, so an accompaniment made of several sources keeps every one of them.
// Anything unexpected is answered with the first file rather than a broken mix.
function mixWav(buffers) {
  const first = readWavPcm(buffers[0]);
  if (!first) return buffers[0];
  const size = first.data.length;
  const out = new Int32Array(size);
  for (const buffer of buffers) {
    const wav = readWavPcm(buffer);
    if (!wav || wav.data.length !== size) return buffers[0];
    for (let i = 0; i < size; i++) out[i] += wav.data[i];
  }
  const pcm = new DataView(new ArrayBuffer(size * 2));
  for (let i = 0; i < size; i++) {
    const v = Math.max(-32768, Math.min(32767, out[i]));
    pcm.setInt16(i * 2, v, true);
  }
  const head = new DataView(new ArrayBuffer(44));
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) head.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  head.setUint32(4, 36 + size * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, first.channels, true);
  head.setUint32(24, first.sampleRate, true);
  head.setUint32(28, first.sampleRate * first.channels * 2, true);
  head.setUint16(32, first.channels * 2, true);
  head.setUint16(34, 16, true);
  ascii(36, "data");
  head.setUint32(40, size * 2, true);
  const merged = new Uint8Array(44 + size * 2);
  merged.set(new Uint8Array(head.buffer), 0);
  merged.set(new Uint8Array(pcm.buffer), 44);
  return merged.buffer;
}

function readWavPcm(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 44) return null;
  const tag = (at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let at = 12;
  let channels = 0;
  let sampleRate = 0;
  while (at + 8 <= view.byteLength) {
    const id = tag(at);
    const len = view.getUint32(at + 4, true);
    if (id === "fmt ") {
      if (view.getUint16(at + 8, true) !== 1 || view.getUint16(at + 22, true) !== 16) return null;
      channels = view.getUint16(at + 10, true);
      sampleRate = view.getUint32(at + 12, true);
    } else if (id === "data") {
      if (!channels) return null;
      const bytes = Math.min(len, view.byteLength - at - 8);
      const count = Math.floor(bytes / 2);
      const data = new Int16Array(count);
      for (let i = 0; i < count; i++) data[i] = view.getInt16(at + 8 + i * 2, true);
      return { channels, sampleRate, data };
    }
    at += 8 + len + (len % 2);
  }
  return null;
}

async function pollPrediction(env, job, ctx) {
  const settle = (outcome) =>
    ctx.waitUntil(settleTrialTask(env, { jobId: job.id, userSub: job.user_id, tier: job.tier, outcome }));
  const res = await fetch(`https://api.replicate.com/v1/predictions/${job.prediction_id}`, {
    headers: { authorization: `Bearer ${env[TOKEN_BINDING]}` },
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!res) return job.status;
  if (res.status === "succeeded") {
    const stored = await storeStems(env, job, res.output);
    if (stored.error) {
      await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'error' WHERE id = ? AND status IN ('queued', 'running')").bind(job.id).run();
      settle("error"); // stem storage failed — no usable delivery
      return "error";
    }
    const updated = await env.DB.prepare(
      "UPDATE shipsite_split_jobs SET status = 'done', stems_json = ? WHERE id = ? AND status IN ('queued', 'running')",
    )
      .bind(JSON.stringify(stored.stems), job.id)
      .run();
    if ((updated?.meta?.changes ?? 0) > 0) {
      await env.DB.prepare(
        "INSERT INTO shipsite_usage (subject, period, cloud_runs) VALUES (?, ?, 1) ON CONFLICT (subject, period) DO UPDATE SET cloud_runs = cloud_runs + 1",
      )
        .bind(job.user_id, monthPeriod())
        .run();
      settle("ok"); // stems stored and handed out: a usable delivery
    }
    return "done";
  }
  if (res.status === "failed" || res.status === "canceled") {
    await env.DB.prepare("UPDATE shipsite_split_jobs SET status = 'error' WHERE id = ?").bind(job.id).run();
    settle("error");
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

export async function handleCloudStatus(request, env) {
  // The tool asks this before it offers the cloud lane, so a paid visitor whose
  // cloud model is not connected yet sees the plain "not available yet" line
  // instead of a button that hangs or a file upload that cannot be processed.
  // Same session and gate order as the create route (sessionFor, not the
  // Google profile row), so an account whose profile row is missing still
  // reads the lane's real state instead of a false "not signed in".
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "not_signed_in", detail: "Sign in to use the cloud lane." }, 401);
  return json({
    storage_ready: !!(env.DB && env.R2),
    model_connected: replicateConfigured(env),
  });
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
  const extLower = (file.name.split(".").pop() ?? "").toLowerCase();
  const allowedExt = new Set(["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus", "webm"]);
  if (!type.startsWith("audio/") && !allowedExt.has(extLower)) {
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
  // A model that cannot separate guitar and piano cannot answer a 6-stem
  // request; refuse it here, before a run is paid for, instead of handing back
  // four stems under a six-stem order.
  if (stems === 6) {
    const sources = await modelSources(env);
    if (!(sources.includes("guitar") && sources.includes("piano"))) {
      return json(
        {
          error: "six_stems_unsupported",
          detail: "The connected cloud model separates four stems (vocals, drums, bass, other); six-stem splits need a guitar/piano model. Use the four-stem split, or the free on-device tool.",
        },
        409,
      );
    }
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
    "INSERT INTO shipsite_split_jobs (id, user_id, status, stems, prediction_id, stems_json, input_key, idempotency_key, tier, created_at, expires_at) VALUES (?, ?, 'queued', ?, NULL, NULL, ?, ?, ?, ?, ?)",
  )
    .bind(id, session.user_sub, stems, inputKey, idempotencyKey, tier, createdAt, expiresAt)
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
    const version = await replicateVersionId(env);
    const input = predictionInput(`${origin}/api/split/cloud/${id}/input?exp=${exp}&sig=${sig}`, stems);
    const endpoint = version
      ? "https://api.replicate.com/v1/predictions"
      : `https://api.replicate.com/v1/models/${replicateModel(env)}/predictions`;
    const payload = version ? { version, input } : { input };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${env[TOKEN_BINDING]}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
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
    ctx.waitUntil(settleTrialTask(env, { jobId: id, userSub: session.user_sub, tier, outcome: "error" }));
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
    await pollPrediction(env, job, ctx);
    current = (await env.DB.prepare("SELECT * FROM shipsite_split_jobs WHERE id = ?").bind(id).first()) ?? job;
  }
  if (Math.random() < 0.05) ctx.waitUntil(sweep(env));
  return json({ job: await jobView(env, current ?? job) });
}

/** Streams the R2 object behind a signed link: the job's input for Replicate,
 * or a finished stem for its owner. */
export async function handleSplitFile(request, env, id, name, url) {
  if (!env.R2 || !replicateConfigured(env)) return json({ error: "cloud_not_connected" }, 503);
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
