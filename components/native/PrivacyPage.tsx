import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { LegalBody } from "@/components/native/LegalBody";
import { uiStringsFor } from "@/lib/ui-strings";
import privacy from "@/content/privacy.json";

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/privacy/" />
      <main id="main">
        <LegalBody doc={privacy} strings={uiStringsFor("en")} />
      </main>
      <SiteFooter config={siteConfig} lastUpdated={privacy.lastCheckedAt} />
    </>
  );
}
