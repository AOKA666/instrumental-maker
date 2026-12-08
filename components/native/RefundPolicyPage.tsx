import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { siteConfig } from "@/lib/site-config";
import { LegalBody } from "@/components/native/LegalBody";
import { uiStringsFor } from "@/lib/ui-strings";
import refund from "@/content/refund-policy.json";

export default function RefundPolicyPage() {
  return (
    <>
      <SiteHeader config={siteConfig} currentPath="/refund-policy/" />
      <main id="main">
        <LegalBody doc={refund} strings={uiStringsFor("en")} />
        <p className="legal-related">
          Who runs this site and how the tool works:{" "}
          <a href="/about/">read about Instrumental Maker</a>.
        </p>
      </main>
      <SiteFooter config={siteConfig} />
    </>
  );
}
