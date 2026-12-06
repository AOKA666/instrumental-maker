import { rich } from "@/lib/rich";
import { DataTable, CheckedLine, type TableData } from "@/components/native/TableBlock";
import type { UiStrings } from "@/lib/ui-strings";

export type LegalSection = {
  id: string;
  title: string;
  body?: string;
  table?: TableData;
};

export type LegalDoc = {
  h1?: string;
  title?: string;
  heroText?: string;
  sections?: LegalSection[];
  faq?: { question: string; answer: string }[];
  ctas?: { label: string; href: string; primary?: boolean }[];
};

/** The reading-column body a legal or policy page renders from approved copy. */
export function LegalBody({ doc, strings }: { doc: LegalDoc; strings: UiStrings }) {
  const h1 = doc.h1 ?? doc.title ?? "";
  return (
    <div className="container">
    <article className="reading legal">
      <h1>{h1}</h1>
      {doc.heroText ? <p className="legal-lede">{doc.heroText}</p> : null}
      <p className="freshness">
        {strings.lastUpdated}{" "}
        <time dateTime="2026-12-06">6 December 2026</time>
      </p>
      {(doc.sections ?? []).map((s) => (
        <section key={s.id} id={s.id}>
          <h2 id={s.id}>{s.title}</h2>
          {s.body
            ? s.body
                .split("\n\n")
                .map((p, i) => <p key={i}>{rich(p)}</p>)
            : null}
          {s.table ? (
            <>
              <DataTable table={s.table} />
              {s.table.lastCheckedAt ? (
                <CheckedLine date={s.table.lastCheckedAt} template={strings.pages.checkedLine} />
              ) : null}
            </>
          ) : null}
        </section>
      ))}
      {doc.faq && doc.faq.length > 0 ? (
        <section>
          <h2>{strings.pages.faqHeading}</h2>
          <div className="faq">
            {doc.faq.map((f) => (
              <details key={f.question}>
                <summary>{f.question}</summary>
                <p>{rich(f.answer)}</p>
              </details>
            ))}
          </div>
        </section>
      ) : null}
      {(doc.ctas ?? []).map((cta) => (
        <p key={cta.href} className="next-tool">
          <a className="quiet-link" href={cta.href}>
            {cta.label}
          </a>
        </p>
      ))}
      <p className="next-tool">
        <a className="quiet-link" href="/">
          {strings.pages.nextTool}
        </a>
      </p>
      </article>
    </div>
  );
}
