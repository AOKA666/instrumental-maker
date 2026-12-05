import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { LegalBody } from "@/components/native/LegalBody";
import { uiStringsFor } from "@/lib/ui-strings";
import cookies from "@/content/cookie-policy.json";

export default function CookiePolicyPage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/cookie-policy/" />
      <main id="main">
        <LegalBody doc={cookies} strings={uiStringsFor("en")} />
      </main>
      <SiteFooter config={siteConfig} lastUpdated={cookies.lastCheckedAt} />
    </>
  );
}
