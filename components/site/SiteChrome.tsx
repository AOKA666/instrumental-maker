"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import type { SiteConfig } from "@/lib/site-config";
import { trackPageView } from "@/lib/track";
import { uiStringsFor } from "@/lib/ui-strings";

/**
 * The site's own chrome, rendered from the stored site config.
 *
 * The header carries the Google sign-in control (data-shipsite-google-login);
 * once the visitor is signed in it shows their account links instead. The
 * footer renders config.footerGroups and the footer note.
 */

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

type AuthState = { checked: boolean; email: string | null };

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const here = withoutTrailingSlash(currentPath ?? pathname ?? "/");
  const [auth, setAuth] = useState<AuthState>({ checked: false, email: null });
  const en = uiStringsFor("en");

  useEffect(() => {
    // fires once per document load (the helper keeps its own guard)
    trackPageView();
    let alive = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    fetch("/api/auth/me", { signal: controller.signal })
      .then(async (res) => {
        if (!alive) return null;
        if (!res.ok) return { email: null as string | null };
        const body = (await res.json().catch(() => null)) as { user?: { email?: string } } | null;
        return { email: body?.user?.email ?? "" };
      })
      .then((state) => {
        if (alive && state) setAuth({ checked: true, email: state.email });
      })
      .catch(() => {
        if (alive) setAuth({ checked: true, email: null });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  const returnTo = currentPath ?? pathname ?? "/";

  return (
    <header className="site-header">
      <div className="bar">
        <a className="brand" href="/">
          {config.brandLogo ? (
            <img className="brand-logo" src={config.brandLogo} alt="" width={28} height={28} />
          ) : (
            <span className="mark" aria-hidden="true" />
          )}
          <span className="brand-name">{config.brandName}</span>
        </a>
        <nav className="nav-links" aria-label="Main">
          {config.nav.map((item) => (
            <a
              key={item.href}
              href={item.href}
              aria-current={here === withoutTrailingSlash(item.href) ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="header-cta">
          {auth.email !== null ? (
            <>
              <a className="account-link" href="/account/">
                {auth.email || en.pages.account.planHeading}
              </a>
              <a className="quiet-link" href="/api/auth/logout">
                {en.signOut}
              </a>
            </>
          ) : (
            <a
              className="btn btn-primary signin-btn"
              data-shipsite-google-login
              href={`/api/auth/google/start?return=${encodeURIComponent(returnTo)}`}
            >
              {en.pages.account.signInGoogle}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

function UpdatedStamp({ iso }: { iso: string }) {
  const [before, after = ""] = uiStringsFor("en").pages.updatedLine.split("{date}");
  return (
    <>
      {before}
      <time dateTime={iso}>{formatDate(iso)}</time>
      {after}
    </>
  );
}

export function SiteFooter({ config, lastUpdated }: { config: SiteConfig; lastUpdated?: string }) {
  return (
    <footer className="site-footer">
      <div className="cols">
        {(config.footerGroups ?? []).map((group) => (
          <div className="footer-group" key={group.title}>
            <h3>{group.title}</h3>
            <ul>
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {config.footerNote ? <p className="footer-note">{config.footerNote}</p> : null}
        {lastUpdated ? (
          <p className="footer-updated">
            <UpdatedStamp iso={lastUpdated} />
          </p>
        ) : null}
      </div>
    </footer>
  );
}
