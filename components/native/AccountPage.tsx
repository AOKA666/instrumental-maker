// /account/: the visitor's own account — sign in, this month's cloud splits,
// and receipts. The account control sits in a panel; the copy's two questions
// are answered beside it in order.

import content from "@/content/account.json";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { AccountArea } from "@/components/AccountArea";
import AccountDetails from "./AccountDetails";
import { Closing, Rich, SplitBody } from "./PageParts";
import { siteConfig } from "@/lib/site-config";

type Item = { title: string; body?: string };
type Section = { id: string; title: string; body?: string; items?: Item[] };
type Copy = { h1: string; heroText?: string; sections?: Section[]; faq?: { question: string; answer: string }[] };

const copy = content as unknown as Copy;

export default function AccountPage() {
  const sections = copy.sections ?? [];
  return (
    <>
      <SiteHeader config={siteConfig} />
      <main id="main">
        <section className="account-head">
          <div className="pd-wrap">
            <h1>{copy.h1}</h1>
            {copy.heroText ? (
              <p className="account-lede">
                <Rich text={copy.heroText} />
              </p>
            ) : null}
          </div>
        </section>

        <section className="account-body" aria-label={copy.h1}>
          <div className="pd-wrap account-grid">
            <div className="ss-stack">
              <AccountArea layout="list" />
              <AccountDetails />
            </div>
            <div className="account-copy">
              {sections.map((section) => (
                <section id={section.id} key={section.id} aria-labelledby={`${section.id}-title`}>
                  <h2 id={`${section.id}-title`}>{section.title}</h2>
                  {section.body ? (
                    <p>
                      <Rich text={section.body} />
                    </p>
                  ) : null}
                  {section.items?.length ? (
                    <ul className="account-list">
                      {section.items.map((item) => (
                        <li key={item.title}>
                          <strong>{item.title}</strong>
                          {item.body ? (
                            <SplitBody body={item.body} keyClass="account-key" detailClass="account-detail" />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ))}
            </div>
          </div>
        </section>

        <Closing text="Your splits live in the tool — sign in here to see the cloud ones." href="/#split" label="Split a song now" />
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
