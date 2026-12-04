"use client";

import { useState, type FormEvent } from "react";
import { type UiStrings } from "@/lib/ui-strings";

/** The site's own contact form; the Worker stores the message in D1. */
export function ContactForm({ strings }: { strings: UiStrings }) {
  const s = strings.pages.contact;
  const [status, setStatus] = useState("");
  const [tone, setTone] = useState<"" | "ok" | "err">("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setTone("");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
          // The page the message came from, so the owner's inbox can show it.
          path: window.location.pathname,
        }),
      });
      if (res.ok) {
        setStatus(s.ok);
        setTone("ok");
        form.reset();
      } else {
        setStatus(res.status === 503 ? s.notConnected : s.err);
        setTone("err");
      }
    } catch {
      setStatus(s.err);
      setTone("err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-shipsite-contact className="contact-form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="cf-email">{s.emailLabel}</label>
        <input
          id="cf-email"
          name="email"
          type="email"
          className="input"
          autoComplete="email"
          required
        />
      </div>
      <div className="field">
        <label htmlFor="cf-message">{s.messageLabel}</label>
        <textarea id="cf-message" name="message" className="input" rows={6} required />
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? s.sending : s.send}
      </button>
      <p
        data-shipsite-status
        role="status"
        aria-live="polite"
        className={`form-status${tone ? ` ${tone}` : ""}`}
      >
        {status}
      </p>
    </form>
  );
}
