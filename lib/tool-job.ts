// The tool's job report (POST /api/_site/events, see .shipsite/plan/owner-accounts.md
// "Events"): one `tool_job` per split, filed at the visitor's first action after the
// result or the failure — a play, a download, a re-run or a settings change, or the
// page being left. Props carry numbers and short codes only, never file names or
// anything the visitor brought. A job that finishes and is then left without a
// further action is filed on pagehide through sendBeacon.

import { track, type EventProps } from "./track";

export type JobOutcome = "success" | "error" | "stopped";
export type NextAction = "play" | "download" | "adjust" | "retry" | "another" | "leave";

type Pending = { props: EventProps; at: number; start: number };

let pending: Pending | null = null;
let listenerInstalled = false;

function push(next: NextAction): void {
  if (!pending) return;
  const { props, at, start } = pending;
  pending = null;
  track("tool_job", { ...props, next, ms: Math.max(0, Math.round(at - start)) });
}

function installListener(): void {
  if (listenerInstalled || typeof window === "undefined") return;
  listenerInstalled = true;
  window.addEventListener("pagehide", () => push("leave"));
}

/**
 * Start a job: its start time and the facts known before it runs. Called once
 * per split, right where task_start is fired.
 */
export function beginJob(props: EventProps): void {
  installListener();
  const now = Date.now();
  pending = { props, at: now, start: now };
}

/**
 * File a job that reached a result or a failure. It waits for the visitor's
 * next action (see push); `next` defaults to "leave" so a job nobody acts on
 * any further is still reported, at pagehide at the latest.
 */
export function endJob(outcome: JobOutcome, props: EventProps): void {
  installListener();
  const now = Date.now();
  if (!pending) {
    pending = { props: { ...props, outcome }, at: now, start: now };
    return;
  }
  pending = { props: { ...pending.props, ...props, outcome }, at: now, start: pending.start };
}

/** The visitor did something after the result: file the job with that next step. */
export function jobNext(next: NextAction): void {
  push(next);
}
