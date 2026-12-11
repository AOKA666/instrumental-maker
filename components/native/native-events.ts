"use client";

// The site's own reporting for the steps the native tool drives: the split
// starting, the split finishing, a file leaving the browser, and a paid plan's
// checkout being opened. Each is reported to the site's own Worker at the
// moment it happens, so the site's own record (POST /api/_site/events) holds
// them. The platform's measurement kit watches for the same steps and drops its
// own report when the site's helper already reported that name, so nothing is
// counted twice.

import { track } from "@/lib/shipsite-events";

/** The split started: the visitor pressed the run button with a song in hand. */
export function reportTaskStart(props: Record<string, string | number | boolean> = {}): void {
  track("task_start", { tool: "stem_split", ...props });
}

/** The split finished: the stems are ready to play and to download. */
export function reportTaskComplete(props: Record<string, string | number | boolean> = {}): void {
  track("task_complete", { tool: "stem_split", ...props });
}

/** A file left the browser: the visitor pressed a download. */
export function reportExport(props: Record<string, string | number | boolean> = {}): void {
  track("export", { tool: "stem_split", ...props });
}

/** A paid plan's checkout was opened by the visitor's press. */
export function reportCheckout(props: Record<string, string | number | boolean> = {}): void {
  track("checkout", { ...props });
}
