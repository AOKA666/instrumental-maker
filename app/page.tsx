import type { Metadata } from "next";
import { siteConfig, findRoute, isPreviewDeployment } from "@/lib/site-config";
import { loadPageContent } from "@/lib/content-loader";
import { PageRenderer } from "@/components/PageRenderer";

const homeRoute = findRoute("/") ?? siteConfig.routes[0];

// SERP-bounded home description (135 characters). The content file's is 198
// characters and still carries the retired flat "nothing is uploaded" claim;
// this names where the free split runs instead, matching the fact sheet,
// until the copy lane's config patch supersedes it.
const HOME_DESCRIPTION =
  "Remove vocals from a song and download the instrumental free, right in your browser. No signup. The free split runs on your own device.";

export async function generateMetadata(): Promise<Metadata> {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return {
    // The same chain PageRenderer uses for pageTitle/pageDescription.
    title: content.title || homeRoute.title || content.h1,
    description: HOME_DESCRIPTION,
    robots: isPreviewDeployment()
      ? { index: false, follow: false }
      : { index: homeRoute.index, follow: true },
  };
}

export default async function HomePage() {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return <PageRenderer route={homeRoute} content={content} config={siteConfig} />;
}
