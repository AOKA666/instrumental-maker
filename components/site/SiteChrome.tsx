"use client";

// The site's header and footer (the chrome contract: one row of nav, the
// account at the right end, every page reachable). The header is a client
// component because aria-current comes from the path the visitor is on, not
// from each page remembering to pass it; both halves take the site config as
// a prop, so the config is the one record of the nav and the footer groups.

import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import { AccountArea } from "@/components/AccountArea";
import { MenuPanel } from "./ChromeClient";

const t = uiStringsFor("en");

const brandMark = (
  <span className="ss-brand-mark" aria-hidden="true">
    <svg width="32" height="32" viewBox="0 0 64 64" fill="none">
      <rect width="64" height="64" rx="13" fill="#7B1B2E" />
      <rect x="18" y="17" width="7" height="30" rx="3.5" fill="#FAFAF8" />
      <rect x="31" y="17" width="15" height="30" rx="3.5" fill="#FAFAF8" />
    </svg>
  </span>
);

function normalizePath(path: string): string {
  if (!path) return "/";
  const withoutQuery = path.split("?")[0].split("#")[0];
  return withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") : "/";
}

function isCurrent(pathname: string, href: string): boolean {
  const here = normalizePath(pathname);
  const target = normalizePath(href);
  if (target === "/") return here === "/";
  return here === target || here.startsWith(`${target}/`);
}

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const fromRoute = usePathname() || "";
  const pathname = fromRoute || currentPath || "/";
  const brand = config.brandName || "Instrumental Maker";
  const items: { label: string; href: string }[] = config.nav;
  return (
    <header className="ss-header" data-shipsite-header-bar>
      <a className="ss-skip" href="#main">
        {t.skipToContent}
      </a>
      <div className="ss-header-row">
        <a className="ss-brand" href="/" aria-label={`${brand} — home`}>
          {config.brandLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="brand-logo" src={config.brandLogo} alt={brand} width={32} height={32} />
          ) : (
            brandMark
          )}
          <span className="ss-brand-name">{brand}</span>
        </a>
        <nav className="ss-nav" aria-label={t.primaryNav}>
          {config.nav.map((item) => (
            <a
              key={item.href}
              href={item.href}
              aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="ss-header-right">
          <div className="ss-header-account">
            <AccountArea />
          </div>
          <a className="ss-header-cta" href="/contact/">
            {t.headerContact}
          </a>
          <MenuPanel items={[...items, { label: "Contact", href: "/contact/" }]} label={t.openMenu} />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const brand = config.brandName || "Instrumental Maker";
  const note =
    config.footerNote ||
    "Splitting a song on your own device never uploads your audio; a cloud split sends the song to our server and is deleted once the stems are made.";
  return (
    <footer className="ss-footer">
      <div className="ss-footer-inner">
        <div className="ss-footer-grid">
          <div className="ss-footer-brand">
            <a className="ss-brand" href="/" aria-label={`${brand} — home`}>
              <span className="ss-brand-mark" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 64 64" fill="none">
                  <rect width="64" height="64" rx="13" fill="#7B1B2E" />
                  <rect x="18" y="17" width="7" height="30" rx="3.5" fill="#FAFAF8" />
                  <rect x="31" y="17" width="15" height="30" rx="3.5" fill="#FAFAF8" />
                </svg>
              </span>
              <span className="ss-brand-name">{brand}</span>
            </a>
            <p className="ss-footer-note">{note}</p>
          </div>
          {(config.footerGroups ?? []).map((group) => (
            <nav className="ss-footer-group" key={group.title} aria-label={group.title}>
              <h2 className="ss-footer-heading">{group.title}</h2>
              <ul>
                {group.links.map((link) => (
                  <li key={link.href + link.label}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="ss-footer-small">
          <span>
            © {new Date().getFullYear()} {brand}
          </span>
          <a href="/privacy/">Privacy</a>
          <a href="/terms/">Terms</a>
          <a href="/refund-policy/">Refunds</a>
          <a href="mailto:hello@instrumentalmaker.online">hello@instrumentalmaker.online</a>
        </div>
      </div>
    </footer>
  );
}
