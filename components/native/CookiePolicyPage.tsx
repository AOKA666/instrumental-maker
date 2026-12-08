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
        <p className="legal-related">
          Who runs this site and how the tool works:{" "}
          <a href="/about/">read about Instrumental Maker</a>.
        </p>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
