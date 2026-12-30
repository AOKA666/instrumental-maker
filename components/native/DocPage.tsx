// Document pages (policies, terms, refunds): a title block, a compact
// contents index leading above one reading column, and each approved section
// in the copy's order.

import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { Rich } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

export type DocItem = { title: string; body?: string };
export type DocTable = {
  caption?: string;
  columns?: string[];
  head?: string[];
  rows?: (string[] | { cells?: string[]; status?: string; recordKey?: string; observedAt?: string })[];
  lastCheckedAt?: string;
};
export type DocImage = { src: string; alt: string; caption?: string };
export type DocSection = {
  id: string;
  title: string;
  body?: string;
  items?: DocItem[];
  steps?: DocItem[];
  table?: DocTable;
  image?: DocImage;
};
export type DocPageContent = {
  h1: string;
  heroText?: string;
  sections: DocSection[];
  faq?: { question: string; answer: string }[];
};

const t = uiStringsFor("en");

function DataTable({ table }: { table: DocTable }) {
  const head = table.head ?? table.columns ?? [];
  const rows = table.rows ?? [];
  if (!rows.length) return null;
  const cells = rows.map((row) => {
    if (Array.isArray(row)) return row;
    if (Array.isArray(row.cells)) return row.cells;
    const record = row as Record<string, string | undefined>;
    return head.map((key) => record[key] ?? "");
  });
  return (
    <div className="doc-table-scroll" role="region" aria-label={table.caption ?? t.docTableLabel} tabIndex={0}>
      <table className="doc-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        {head.length ? (
          <thead>
            <tr>
              {head.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {cells.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) =>
                cellIndex === 0 && head.length === 0 ? (
                  <th key={cellIndex} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={cellIndex}><Rich text={cell} /></td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DocumentPage({ content }: { content: DocPageContent }) {
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <header className="doc-head">
          <div className="pd-wrap">
            <h1>{content.h1}</h1>
            {content.heroText ? (
              <p className="doc-lede">
                <Rich text={content.heroText} />
              </p>
            ) : null}
          </div>
        </header>

        <div className="pd-wrap doc-grid">
          <nav className="doc-toc" aria-label={t.docOnThisPage}>
            <ol>
              {content.sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.title}</a>
                </li>
              ))}
            </ol>
          </nav>

          <article className="doc-body">
            {content.sections.map((section) => (
              <section id={section.id} key={section.id} aria-labelledby={`${section.id}-title`}>
                <h2 id={`${section.id}-title`}>{section.title}</h2>
                {section.body ? (
                  <p>
                    <Rich text={section.body} />
                  </p>
                ) : null}
                {section.items?.length ? (
                  <div className="doc-defs">
                    {section.items.map((item) => (
                      <div className="doc-def" key={item.title}>
                        <h3>{item.title}</h3>
                        {item.body ? <p><Rich text={item.body} /></p> : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                {section.steps?.length ? (
                  <ol className="doc-list doc-list-numbered">
                    {section.steps.map((step) => (
                      <li key={step.title}>
                        <strong>{step.title}</strong>
                        {step.body ? (
                          <>
                            {" — "}
                            <Rich text={step.body} />
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : null}
                {section.table ? <DataTable table={section.table} /> : null}
                {section.image ? (
                  <figure className="doc-figure">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={section.image.src} alt={section.image.alt} loading="lazy" decoding="async" />
                    {section.image.caption ? <figcaption>{section.image.caption}</figcaption> : null}
                  </figure>
                ) : null}
              </section>
            ))}

            {content.faq?.length ? (
              <section id="questions" aria-labelledby="questions-title">
                <h2 id="questions-title">{t.docQuestions}</h2>
                <div className="pd-faq">
                  {content.faq.map((entry) => (
                    <details key={entry.question}>
                      <summary>{entry.question}</summary>
                      <p>
                        <Rich text={entry.answer} />
                      </p>
                    </details>
                  ))}
                </div>
              </section>
            ) : null}

            <p className="doc-tool-link">
              <a href="/#split">{t.docBackToTool}</a>
            </p>
          </article>
        </div>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
