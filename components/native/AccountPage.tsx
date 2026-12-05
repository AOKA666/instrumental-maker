"use client";

// The account page as a native route: PageRenderer owns <html lang>, the
// header/footer contract and the page's schema, so this component renders the
// body only (the standalone app/account route left the document without a
// lang attribute).
//
// What it shows:
//   * GET /api/auth/me 401 -> signed out, with the Google sign-in entry;
//     200 { email } -> the signed-in email, the plan line and sign-out.
//   * GET /api/pay/plan  -> the tier and the month's remaining cloud runs.
//   * POST /api/pay/portal -> the Waffo customer portal (paid tiers only).
//   * POST /api/auth/logout -> ends the session, back to the home page.
//   * ?manage=1 (the header's "Manage billing" link) opens the portal as soon
//     as the session is known to be signed in.

import { useEffect, useState } from "react";

import { uiStringsFor } from "../../lib/ui-strings";

import type { NativeRouteProps } from "./registry.tsx";

type SessionState =
  | { kind: "loading" }
  | { kind: "signed-out"; failed: boolean }
  | { kind: "signed-in"; email: string };

type PlanState = { tier: string; left: number | null; total: number | null } | null;

function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, key: string) =>
    key in values ? String(values[key]) : `{${key}}`,
  );
}

function readSearch(name: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

export default function AccountPage({ content, config }: NativeRouteProps) {
  const copy = uiStringsFor(config.language).pages.account;
  const [state, setState] = useState<SessionState>({ kind: "loading" });
  const [plan, setPlan] = useState<PlanState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [signingOutBusy, setSigningOutBusy] = useState(false);
  const [manageRequested, setManageRequested] = useState(false);

  useEffect(() => {
    setManageRequested(readSearch("manage") === "1");
  }, []);

  // The session, then the plan: /api/auth/me answers 401 when signed out and
  // 200 { email } when signed in.
  useEffect(() => {
    let stopped = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", {
          credentials: "same-origin",
          headers: { accept: "application/json" },
        });
        if (res.status === 401) {
          if (!stopped) setState({ kind: "signed-out", failed: false });
          return;
        }
        const body = await res.json().catch(() => null);
        const email = typeof body?.email === "string" ? body.email : null;
        if (!res.ok || !email) {
          if (!stopped) setState({ kind: "signed-out", failed: true });
          return;
        }
        if (stopped) return;
        setState({ kind: "signed-in", email });
        try {
          const planRes = await fetch("/api/pay/plan", {
            credentials: "same-origin",
            headers: { accept: "application/json" },
          });
          if (!planRes.ok) return;
          const planBody = await planRes.json().catch(() => null);
          if (stopped) return;
          const limits = planBody?.limits ?? {};
          setPlan({
            tier: typeof planBody?.tier === "string" ? planBody.tier : "free",
            left:
              typeof limits.cloud_runs_remaining === "number"
                ? limits.cloud_runs_remaining
                : null,
            total:
              typeof limits.cloud_runs_limit === "number" ? limits.cloud_runs_limit : null,
          });
        } catch {
          /* the plan line simply does not show */
        }
      } catch {
        if (!stopped) setState({ kind: "signed-out", failed: true });
      }
    })();
    return () => {
      stopped = true;
    };
  }, []);

  async function openPortal() {
    setPortalBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/pay/portal", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = await res.json().catch(() => null);
      if (res.ok && typeof body?.url === "string") {
        window.location.href = body.url;
        return;
      }
      setNotice(copy.notConnected);
    } catch {
      setNotice(copy.notConnected);
    } finally {
      setPortalBusy(false);
    }
  }

  // The header's "Manage billing" link points here with ?manage=1: open the
  // Waffo customer portal once the visitor is known to be signed in.
  useEffect(() => {
    if (!manageRequested || state.kind !== "signed-in") return;
    void openPortal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manageRequested, state.kind]);

  async function signOut() {
    setSigningOutBusy(true);
    setNotice(null);
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      /* the reload below reads the session again anyway */
    }
    window.location.href = "/";
  }

  const planLine =
    plan && plan.tier !== "free" && plan.left !== null && plan.total !== null
      ? format(copy.cloudLeft, { left: plan.left, total: plan.total })
      : null;

  return (
    <main id="main" className="account-shell">
      <div className="container">
        <article className="account-panel-card">
          <h1 className="text-title">{copy.planHeading}</h1>
          <p className="account-intro">{copy.accountIntro}</p>

          {state.kind === "loading" ? (
            <p className="account-status" aria-busy="true">
              {copy.checking}
            </p>
          ) : null}

          {state.kind === "signed-out" ? (
            <div className="account-signed-out">
              <p className="account-lede">{copy.signedOutBody}</p>
              {state.failed ? (
                <p className="form-note" role="status">
                  {copy.signInFailed}
                </p>
              ) : null}
              <p className="account-actions">
                <a
                  className="btn btn-primary"
                  href="/api/auth/google/start"
                  data-shipsite-google-login
                >
                  {copy.signInGoogle}
                </a>
              </p>
            </div>
          ) : null}

          {state.kind === "signed-in" ? (
            <div className="account-signed-in" data-signed-in="true">
              <p className="account-email">
                <span className="account-email-label">{copy.signedInAs}</span>{" "}
                <strong data-account-email>{state.email}</strong>
              </p>
              {planLine ? <p className="account-plan-line">{planLine}</p> : null}
              <p className="account-actions">
                {plan && plan.tier !== "free" ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void openPortal()}
                    disabled={portalBusy}
                  >
                    {portalBusy ? copy.working : copy.manageBilling}
                  </button>
                ) : (
                  <a className="btn btn-primary" href="/pricing/">
                    {copy.seePlans}
                  </a>
                )}
                <button
                  type="button"
                  className="quiet-link account-signout"
                  onClick={() => void signOut()}
                  disabled={signingOutBusy}
                >
                  {signingOutBusy ? copy.working : copy.signOut}
                </button>
              </p>
              {notice ? (
                <p className="form-note" role="status">
                  {notice}
                </p>
              ) : null}
            </div>
          ) : null}

          {(content?.sections ?? []).length > 0 ? (
            <div className="account-notes">
              {(content?.sections ?? []).map((section) => (
                <section key={section.id} id={section.id} className="account-note">
                  <h2 className="text-title">{section.title}</h2>
                  <p>{renderCopy(section.body)}</p>
                  {(section.items ?? []).map((item, i) => (
                    <p key={i}>{renderCopy(item.body)}</p>
                  ))}
                </section>
              ))}
            </div>
          ) : null}
        </article>
      </div>
    </main>
  );
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
