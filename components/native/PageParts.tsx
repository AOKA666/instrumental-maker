// Shared page pieces: approved copy rendered as written (with its links),
// plus the section rhythm the whole site uses.

import type { ReactNode } from "react";

export type ContentItem = { title: string; body?: string };
export type ContentStep = { title: string; body?: string };
export type ContentSection = {
  id: string;
  title: string;
  body?: string;
  items?: ContentItem[];
  steps?: ContentStep[];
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
        <p>{text}</p>
        <a className="pd-closing-link" href={href}>
          {label}
        </a>
      </div>
    </section>
  );
}
