import type { ReactNode } from "react";

/** Render approved copy that may carry [text](href) links inline. */
export function rich(text: string): ReactNode {
  const parts = text.split(/(\[[^\]]+\]\([^)\s]+\))/g);
  return parts.map((part, i) => {
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (m) {
      return (
        <a key={i} href={m[2]} className="rich-link">
          {m[1]}
        </a>
      );
    }
    return part;
  });
}
