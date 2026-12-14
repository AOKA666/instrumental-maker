// Shared page pieces: approved copy rendered as written (with its links),
// plus the section rhythm the whole site uses.

import type { ReactNode } from "react";

export type ContentItem = { title: string; body?: string };
export type ContentStep = { title: string; body?: string };
export type ContentTable = { head: string[]; rows: string[][] };
export type SectionFigure = {
  src: string;
  alt: string;
  caption?: string;
  credit?: string;
  sourceUrl?: string;
};
export type ContentSection = {
  id: string;
  title: string;
  body?: string;
  items?: ContentItem[];
  steps?: ContentStep[];
  table?: ContentTable;
  image?: SectionFigure;
  diagram?: boolean;
};
export type FaqEntry = { question: string; answer: string };

/** "[label](/href)" inside approved copy becomes a real link. */
export function Rich({ text }: { text: string }) {
  if (!text) return null;
  const parts: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <a key={`link-${key++}`} href={match[2]}>
        {match[1]}
      </a>,
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** A waveform pulled apart into stems, drawn in code — the scanning visitor's anchor. */
function WaveSplitDiagram() {
  const bars = (n: number, seed: number, y: number, h: number, fill: string) =>
    Array.from({ length: n }, (_, i) => {
      const t = Math.abs(Math.sin((i + seed) * 1.7));
      const bh = h * (0.25 + 0.75 * t);
      return (
        <rect
          key={`${seed}-${i}`}
          x={i * 18 + 6}
          y={y + (h - bh) / 2}
          width={10}
          height={bh}
          rx={5}
          fill={fill}
        />
      );
    });
  return (
    <svg
      className="pd-wave"
      viewBox="0 0 720 224"
      role="img"
      aria-label="Diagram: the song you drop in is one mixed waveform, and the split returns a vocal stem and an instrumental stem"
    >
      <text x="6" y="12" className="pd-wave-label">
        the song you drop in
      </text>
      {bars(38, 0, 20, 52, "var(--wave-mix)")}
      <path
        d="M360 80v14m-6-7 6 7 6-7"
        stroke="var(--wave-arrow)"
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text x="6" y="104" className="pd-wave-label">
        vocal stem
      </text>
      {bars(38, 5, 110, 40, "var(--wave-vocal)")}
      <text x="6" y="164" className="pd-wave-label">
        instrumental stem
      </text>
      {bars(38, 9, 170, 40, "var(--wave-inst)")}
    </svg>
  );
}

function SectionTable({ table }: { table: ContentTable }) {
  return (
    <div className="doc-table-scroll pd-table-scroll">
      <table className="doc-table">
        <thead>
          <tr>
            {table.head.map((cell, i) => (
              <th key={`h-${i}`} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={`r-${r}`}>
              {row.map((cell, c) =>
                c === 0 ? (
                  <th key={`c-${c}`} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={`c-${c}`}><Rich text={cell} /></td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Sections({ sections }: { sections: ContentSection[] }) {
  return (
    <>
      {sections.map((section, index) => {
        const band = section.id === "where-it-runs";
        return (
          <section
            className={`pd-section${band ? " pd-band" : ""}`}
            id={section.id}
            key={section.id}
            aria-labelledby={`${section.id}-title`}
            data-index={index}
          >
            <div className="pd-wrap">
              {section.steps?.length ? (
                <div className="pd-split">
                  <div className="pd-split-lead">
                    <h2 id={`${section.id}-title`}>{section.title}</h2>
                    {section.body ? (
                      <p className="pd-lede">
                        <Rich text={section.body} />
                      </p>
                    ) : null}
                  </div>
                  <ol className="pd-steps">
                    {section.steps.map((step, stepIndex) => (
                      <li key={step.title}>
                        <span className="pd-step-num" aria-hidden="true">
                          {stepIndex + 1}
                        </span>
                        <div>
                          <h3>{step.title}</h3>
                          {step.body ? (
                            <p>
                              <Rich text={step.body} />
                            </p>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <>
                  <h2 id={`${section.id}-title`}>{section.title}</h2>
                  {section.body ? (
                    <p className="pd-lede">
                      <Rich text={section.body} />
                    </p>
                  ) : null}
                  {section.items?.length ? (
                    <ul className={`pd-cards pd-cards-${Math.min(section.items.length, 4)}`}>
                      {section.items.map((item) => (
                        <li className="pd-card" key={item.title}>
                          <h3>{item.title}</h3>
                          {item.body ? (
                            <p>
                              <Rich text={item.body} />
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
              {section.diagram ? (
                <figure className="pd-figure pd-figure-diagram">
                  <WaveSplitDiagram />
                </figure>
              ) : null}
              {section.table ? <SectionTable table={section.table} /> : null}
              {section.image ? (
                <figure className="pd-figure">
                  <img src={section.image.src} alt={section.image.alt} loading="lazy" />
                  {section.image.credit || section.image.caption ? (
                    <figcaption>
                      {section.image.sourceUrl ? (
                        <a href={section.image.sourceUrl}>
                          {section.image.credit ?? section.image.caption}
                        </a>
                      ) : (
                        (section.image.credit ?? section.image.caption)
                      )}
                    </figcaption>
                  ) : null}
                </figure>
              ) : null}
            </div>
          </section>
        );
      })}
    </>
  );
}

export function Faq({ entries, title = "Questions people ask first" }: { entries: FaqEntry[]; title?: string }) {
  if (!entries?.length) return null;
  return (
    <section className="pd-section" id="faq" aria-labelledby="faq-title">
      <div className="pd-wrap pd-faq-wrap">
        <h2 id="faq-title">{title}</h2>
        <div className="pd-faq">
          {entries.map((entry) => (
            <details key={entry.question}>
              <summary>{entry.question}</summary>
              <p>
                <Rich text={entry.answer} />
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Closing({ text, href = "#split", label }: { text: string; href?: string; label: string }) {
  return (
    <section className="pd-closing">
      <div className="pd-wrap pd-closing-inner">
        <p>
              <Rich text={text} />
            </p>
        <a className="pd-closing-link" href={href}>
          {label}
        </a>
      </div>
    </section>
  );
}
