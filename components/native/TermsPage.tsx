import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { LegalBody } from "@/components/native/LegalBody";
import { uiStringsFor } from "@/lib/ui-strings";
import terms from "@/content/terms.json";

export default function TermsPage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/terms/" />
      <main id="main">
        <LegalBody doc={terms} strings={uiStringsFor("en")} />
      </main>
      <SiteFooter config={siteConfig} lastUpdated={terms.lastCheckedAt} />
    </>
  );
}
