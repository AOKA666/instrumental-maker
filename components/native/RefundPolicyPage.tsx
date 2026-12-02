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
      </main>
      <SiteFooter config={siteConfig} lastUpdated={refund.lastCheckedAt} />
    </>
  );
}
