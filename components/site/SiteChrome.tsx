// The site's header and footer (the chrome contract: one row of nav, the
// account at the right end, every page reachable). Server components; the
// path-aware bits are small client leaves handed their data as props, so
// lib/site-config.json never reaches a client bundle.

import siteConfig from "@/lib/site-config.json";
import { uiStringsFor } from "@/lib/ui-strings";
import { AccountArea } from "@/components/AccountArea";
import { NavLinks, MenuPanel } from "./ChromeClient";

type NavItem = { label: string; href: string; description?: string };
type FooterLink = { label: string; href: string; description?: string };
type FooterGroup = { title?: string; heading?: string; label?: string; links: FooterLink[] };
type Config = {
  siteName?: string;
  brandName?: string;
  footerNote?: string;
  nav?: NavItem[];
  footerGroups?: FooterGroup[];
};

const config = siteConfig as unknown as Config;
const t = uiStringsFor("en");

const brand = config.brandName || config.siteName || "Instrumental Maker";
const nav: NavItem[] = Array.isArray(config.nav) ? config.nav : [];
const groups: FooterGroup[] = Array.isArray(config.footerGroups) ? config.footerGroups : [];

// The header's links: the site's own nav, without the home entry (the brand
// is the way home), plus About and Contact when the config does not carry
// them — every top-level page must be reachable from the header or footer.
const headerLinks: NavItem[] = [
  ...nav.filter((item) => item.href !== "/"),
];

export function SiteHeader() {
  return (
    <header className="ss-header" data-shipsite-header-bar>
      <a className="ss-skip" href="#main">
        {t.skipToContent}
      </a>
      <div className="ss-header-row">
        <a className="ss-brand" href="/" aria-label={`${brand} — home`}>
          <span className="ss-brand-mark" aria-hidden="true">
            <svg width="32" height="32" viewBox="0 0 64 64" fill="none">
              <rect width="64" height="64" rx="13" fill="#7B1B2E" />
              <rect x="18" y="17" width="7" height="30" rx="3.5" fill="#FAFAF8" />
              <rect x="31" y="17" width="15" height="30" rx="3.5" fill="#FAFAF8" />
            </svg>
          </span>
          <span className="ss-brand-name">{brand}</span>
        </a>
        <NavLinks items={headerLinks} label={t.primaryNav} />
        <div className="ss-header-right">
          <div className="ss-header-account">
            <AccountArea />
          </div>
          <a className="ss-header-cta" href="/contact/">
            {t.headerContact}
          </a>
          <MenuPanel items={[...headerLinks, { label: "Contact", href: "/contact/" }]} label={t.openMenu} />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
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
          {groups.map((group, index) => (
            <nav
              className="ss-footer-group"
              key={group.title || group.heading || group.label || index}
              aria-label={group.title || group.heading || group.label || "Footer"}
            >
              <h2 className="ss-footer-heading">{group.title || group.heading || group.label}</h2>
              <ul>
                {(group.links || []).map((link) => (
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
        </div>
      </div>
    </footer>
  );
}
