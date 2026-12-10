"use client";

// The header's path-aware leaves: the desktop nav (aria-current on the page
// the visitor is on) and the phone menu. Both get their items as props.

import { usePathname } from "next/navigation";
import { useState } from "react";
import { AccountArea } from "@/components/AccountArea";

type Item = { label: string; href: string };

function isCurrent(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/" || pathname === "";
  return pathname === href || pathname === href.replace(/\/$/, "") || pathname.startsWith(href);
}

export function NavLinks({ items, label }: { items: Item[]; label: string }) {
  const pathname = usePathname() || "";
  return (
    <nav className="ss-nav" aria-label={label}>
      {items.map((item) => (
        <a key={item.href} href={item.href} aria-current={isCurrent(pathname, item.href) ? "page" : undefined}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}

export function MenuPanel({ items, label }: { items: Item[]; label: string }) {
  const pathname = usePathname() || "";
  const [open, setOpen] = useState(false);
  return (
    <div className="ss-menu">
      <button
        type="button"
        className="ss-menu-button"
        aria-expanded={open}
        aria-controls="ss-menu-panel"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="ss-menu-bars" aria-hidden="true">
          <span />
          <span />
        </span>
        {label}
      </button>
      {open ? (
        <div className="ss-menu-panel" id="ss-menu-panel">
          <nav aria-label={label}>
            <ul>
              {items.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <AccountArea layout="list" />
        </div>
      ) : null}
    </div>
  );
}
