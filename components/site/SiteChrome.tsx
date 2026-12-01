"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

import type { SiteConfig } from "@/lib/site-config";
import { trackPageView } from "@/lib/track";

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

  useEffect(() => {
    // fires once per document load (the helper keeps its own guard)
    trackPageView();
  }, []);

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
      </div>
    </header>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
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
      </div>
    </footer>
  );
}
