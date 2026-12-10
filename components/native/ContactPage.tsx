"use client";

// /contact/: the message form is the page. What to send sits beside it, and the
// status line under the button says whether the message was stored.

import { useState, type FormEvent } from "react";
import content from "@/content/contact.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Rich } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

const t = uiStringsFor("en");

export default function ContactPage() {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [status, setStatus] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setState("sending");
    setStatus(t.contactSending);
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
          path: window.location.pathname,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; stored?: boolean; error?: string };
      if (response.ok && !body.error && (body.stored ?? body.ok ?? false)) {
        setState("sent");
        setStatus(t.contactSent);
        form.reset();
      } else {
        setState("error");
        setStatus(t.contactFailed);
      }
    } catch {
      setState("error");
      setStatus(t.contactFailed);
    }
  }

  type ContactImage = { src: string; alt: string; credit?: string };
type ContactSection = { id: string; title: string; body?: string; items?: { title: string; body?: string }[]; image?: ContactImage };

  const whatSection = content.sections.find((section) => section.id === "what-to-write-about") as ContactSection | undefined;
  const rest = content.sections.filter((section) => section.id !== "what-to-write-about");

  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="contact-head">
          <div className="pd-wrap">
            <h1>{content.h1}</h1>
            <p className="contact-lede">
              <Rich text={content.heroText} />
            </p>
          </div>
        </section>

        <section className="contact-body" id="message" aria-labelledby="contact-form-title">
          <div className="pd-wrap contact-grid">
            <div className="contact-card">
              <h2 id="contact-form-title">{t.contactFormTitle}</h2>
              <form data-shipsite-contact onSubmit={submit} className="contact-form">
                <label className="contact-field">
                  <span>{t.contactEmailLabel}</span>
                  <input type="email" name="email" required autoComplete="email" placeholder="you@example.com" />
                </label>
                <label className="contact-field">
                  <span>{t.contactMessageLabel}</span>
                  <textarea name="message" required rows={7} placeholder={t.contactMessagePlaceholder} />
                </label>
                <button type="submit" className="contact-submit" aria-busy={state === "sending" ? "true" : "false"}>
                  {state === "sending" ? t.contactSending : t.contactSend}
                </button>
                <p
                  className="contact-status"
                  data-shipsite-status
                  role="status"
                  aria-live="polite"
                  data-state={state}
                >
                  {status}
                </p>
              </form>
            </div>

            <div className="contact-side">
              {whatSection?.image ? (
                <figure className="contact-figure">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={whatSection.image.src}
                    alt={whatSection.image.alt}
                    width={900}
                    height={600}
                    loading="lazy"
                    decoding="async"
                  />
                  {whatSection.image.credit ? <figcaption>{whatSection.image.credit}</figcaption> : null}
                </figure>
              ) : null}
              {whatSection ? (
                <div className="contact-what" id={whatSection.id}>
                  <h2>{whatSection.title}</h2>
                  {whatSection.body ? (
                    <p>
                      <Rich text={whatSection.body} />
                    </p>
                  ) : null}
                  {whatSection.items?.length ? (
                    <ul>
                      {whatSection.items.map((item) => (
                        <li key={item.title}>
                          <strong>{item.title}</strong>
                          {item.body ? (
                            <>
                              {" — "}
                              <Rich text={item.body} />
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {rest.map((section) => (
          <section className="pd-section" id={section.id} key={section.id} aria-labelledby={`${section.id}-title`}>
            <div className="pd-wrap">
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.body ? (
                <p className="pd-lede">
                  <Rich text={section.body} />
                </p>
              ) : null}
            </div>
          </section>
        ))}

      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
