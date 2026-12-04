"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import type { SiteConfig } from "@/lib/site-config";
import { trackPageView } from "@/lib/track";
import { uiStringsFor } from "@/lib/ui-strings";

/**
 * The site's own chrome, rendered from the stored site config.
 *
 * Free-first launch: the chrome carries no sign-in and no checkout control
 * (Google sign-in and the payment platform are not connected yet — a later
 * change turns them on). The header strip renders config.nav; the footer
 * renders config.footerGroups and the footer note.
 */

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const here = withoutTrailingSlash(currentPath ?? pathname ?? "/");
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    // fires once per document load (the helper keeps its own guard)
    trackPageView();
  }, []);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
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
        <button
          type="button"
          className="nav-toggle"
          aria-expanded={navOpen}
          aria-controls="site-nav"
          onClick={() => setNavOpen((v) => !v)}
        >
          Menu
        </button>
        <nav id="site-nav" className={navOpen ? "nav-links nav-open" : "nav-links"} aria-label="Main">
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
      </div>
      </header>
    </>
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
        <p className="footer-credit">
          <a href="https://shipsite.ai" rel="noreferrer">Made with ShipSite.ai</a>
        </p>
      </div>
    </footer>
  );
}
