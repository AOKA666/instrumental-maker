import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import HowVocalSeparationWorksPage from "./HowVocalSeparationWorksPage";
import AboutPage from "./AboutPage";
import AccountPage from "./AccountPage";
import ContactPage from "./ContactPage";
import CookiePolicyPage from "./CookiePolicyPage";
import CookiesPage from "./CookiesPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPolicyPage from "./RefundPolicyPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";
import VocalRemoverPage from "./VocalRemoverPage";
import StemSplitterPage from "./StemSplitterPage";
import AcapellaExtractorPage from "./AcapellaExtractorPage";
import KaraokeVersionMakerPage from "./KaraokeVersionMakerPage";
import MakeInstrumentalFromSongPage from "./MakeInstrumentalFromSongPage";
import RemoveVocalsFromSongPage from "./RemoveVocalsFromSongPage";
import RemoveVocalsPage from "./RemoveVocalsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/about/": AboutPage,
  "/account/": AccountPage,
  "/contact/": ContactPage,
  "/cookie-policy/": CookiePolicyPage,
  "/how-vocal-separation-works/": HowVocalSeparationWorksPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/vocal-remover/": VocalRemoverPage,
  "/stem-splitter/": StemSplitterPage,
  "/acapella-extractor/": AcapellaExtractorPage,
  "/karaoke-version-maker/": KaraokeVersionMakerPage,
  "/make-instrumental-from-song/": MakeInstrumentalFromSongPage,
  "/remove-vocals-from-song/": RemoveVocalsFromSongPage,
  "/remove-vocals/": RemoveVocalsPage,
};

