// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary = {
  skipToContent: "Skip to content",
  brandName: "Instrumental Maker",
  primaryNav: "Primary",
  openMenu: "Menu",
  closeMenu: "Close menu",
  headerContact: "Contact",
  footerHome: "Home",

  // ---- document pages -----------------------------------------------------
  docOnThisPage: "On this page",
  docLastChecked: "Checked",
  docTableLabel: "Table",
  docQuestions: "Questions",
  docBackToTool: "Split a song into stems",

  // ---- the split tool -----------------------------------------------------
  toolDropTitle: "Drop a song here",
  toolDropOr: "or",
  toolChooseFile: "Choose file",
  toolDropHint: "Choose an MP3, WAV, M4A or OGG up to 8 minutes long.",
  toolFileRemove: "Remove",
  toolFileOnDevice: "on this device",
  toolStemsLabel: "Stems",
  toolStems2: "Vocals and instrumental",
  toolStems6: "Six stems (Studio) - vocals, drums, bass, guitar, piano, other",
  toolStems4: "Four stems: vocals, drums, bass, other",
  toolModeLabel: "Separation mode",
  toolModeAi: "Fast AI (on device · ~12s · free)",
  toolModeAiHd: "Studio AI (on device · higher precision · slower)",
  toolModeQuick: "Instant DSP (no download)",
  toolModeCloud: "Cloud GPU (server · Maker / Studio)",
  toolModeCloudReady: "Cloud GPU (server · {remaining} left)",
  toolHintAi: "Fast 2-stem AI downloads ~20 MB once and splits a 3-min song in ~12s (4-stem ~180 MB). Your audio never leaves this device.",
  toolHintAiHd: "High-precision local AI downloads ~59 MB once for cleanest vocal removal. Takes longer on CPU; your audio stays on this device.",
  toolHintQuick: "Zero-download fallback for older devices. Some vocals and instruments may overlap.",
  toolHintCloud: "Runs on our cloud GPU servers — no model download, studio quality, longer songs and batches. Files expire after 24 hours.",
  toolHintCloudUpgrade: "Cloud splits are included with Maker and Studio plans. Switch back to Fast AI to split free on this device.",
  toolHintCloudUnavailable: "Cloud separation is temporarily unavailable. Use on-device Fast AI instead.",
  toolDemoTitle: "Hear it right now · Not Logging Out",
  toolDemoOriginal: "Original",
  toolDemoInstrumental: "Instrumental",
  toolDemoVocals: "Vocals",
  toolDemoPlay: "Play instant demo",
  toolDemoPause: "Pause instant demo",
  toolPreviewReady: "First {seconds}s ready — listen while the rest finishes",
  toolPreviewPlay: "Play preview",
  toolPreviewPause: "Pause preview",
  toolStageAiLoading: "Loading AI model…",
  toolStageAiSeparating: "Separating with AI…",
  // Model-loading feedback: download progress, a slow-connection nudge, a
  // timeout with retry and a no-download fallback, plus the aria-live texts a
  // component reads out so progress and timeout reach screen readers.
  toolModelProgress: "Downloading the AI model — {percent}% of about {total} MB.",
  toolModelSlow: "Still downloading the AI model. On a slower connection this can take a few minutes.",
  toolModelTimeout: "The AI model download is taking unusually long. Check your connection and retry, or pick Instant DSP — it needs no download.",
  toolModelRetry: "Retry the model download",
  toolModelLiveLoading: "Loading AI model, {percent} percent downloaded.",
  toolModelLiveTimeout: "The AI model download timed out. Press retry, or switch to Instant DSP.",
  toolStageCloudUpload: "Uploading to cloud…",
  toolStageCloudRunning: "Separating on cloud GPU…",
  toolEtaAi: "Using GPU / multi-thread acceleration on this device.",
  toolEtaCloud: "Runs on our server — typically finishes in 10–30 seconds.",
  toolErrorAi: "AI separation failed. Check your connection or select Quick mode and retry.",
  toolErrorCloudFailed: "Cloud separation failed — try again, or switch to on-device AI.",
  toolErrorCloudAllowance: "You have used this month's cloud splits. Switch to on-device AI to keep splitting free.",
  toolErrorCloudUnavailable: "The cloud lane is not connected right now. Use on-device AI instead.",
  toolErrorCloudSignIn: "Sign in with a Maker or Studio plan to run cloud splits, or switch to on-device AI for free.",
  toolBatchHint: "Batch queue: up to {max} songs in one cloud run.",
  toolBatchStatusWaiting: "Waiting",
  toolBatchStatusRunning: "Splitting…",
  toolBatchStatusDone: "Done",
  toolBatchStatusError: "Failed",
  toolBatchViewResult: "View stems",
  toolPaywallLimitTitle: "This song is {minutes} min — free browser splits stop at 8 min.",
  toolPaywallLimitWorkaround: "Trim the song to 8 minutes or split it in sections for free.",
  toolPaywallResultTitle: "Want 10-second cloud GPU splits with longer songs?",
  toolPaywallBullet1: "60 cloud splits a month on our GPU servers (no local download or slowdown)",
  toolPaywallBullet2: "Songs up to 20 min and 5-song batches (Studio: 30 min, 10 songs)",
  toolPaywallBullet3: "Cancel anytime — keeps your free on-device splits forever",
  toolPaywallWorkaround: "Or keep splitting on this device for free — no account, no daily cap.",
  toolPaywallCloudTitle: "Cloud splits are part of Maker and Studio",
  toolPaywallCloudBtn: "Get Maker — $4.50 first month",
  toolPaywallCloudTerms: "then $9/month · 60 cloud splits · cancel anytime",
  toolPaywallSwitchLocal: "Use on-device AI free",
  toolFreeLabel: "Free",
  toolPaidLabel: "Maker",
  toolStartCloud: "Split in the cloud",
  toolStartCloudBatch: "Split {count} songs in the cloud",
  toolStartIdle: "Add a song to split",
  toolStartReady: "Split this song",
  toolStartWorking: "Splitting this song",
  toolStopped: "Split stopped. Your song is still here.",
  toolCancel: "Cancel this split",
  toolEta: "About {seconds} seconds left on this device.",
  toolEtaOne: "About a second left on this device.",
  toolEtaMinutes: "About {minutes} minutes left on this device.",
  // Shown until the engine has measured enough of this split to estimate what is left.
  toolEtaPending: "Usually a minute or two on this device.",
  // The separating is over and the files are being written: no estimate is left to give.
  toolEtaFinishing: "Finishing up.",
  toolElapsed: "Elapsed {time}",
  toolWorkingStage: "Separating vocals and instrumental",
  toolStageRead: "Reading the file",
  toolStageAnalyse: "Analysing the repeated background",
  toolStageMasks: "Building masks",
  toolStageWrite: "Writing WAV and MP3",
  toolStepRead: "Read the file",
  toolStepModel: "Load AI model",
  toolStepAnalyse: "Analysed the repeated background",
  toolStepMasks: "Building masks",
  toolStepSeparate: "Separating stems",
  toolStepWrite: "Writing WAV and MP3",
  toolProgressLabel: "Split progress",
  toolStemVocals: "Vocals",
  toolStemInstrumental: "Instrumental",
  toolStemDrums: "Drums",
  toolStemBass: "Bass",
  toolStemGuitar: "Guitar",
  toolStemPiano: "Piano",
  toolStemOther: "Other",
  toolPlay: "Play {stem}",
  toolPause: "Pause {stem}",
  toolSeek: "Seek through {stem}",
  toolDownloadWav: "Download {stem} WAV",
  toolDownloadingWav: "Downloading {stem}…",
  toolDownloadMp3: "Download {stem} MP3",
  toolDownloadingMp3: "Downloading {stem}…",
  toolMp3Working: "Encoding {stem} MP3",
  toolMeasureSplit: "Split time on this device",
  toolMeasureShare: "Vocal share of the song's energy",
  toolMeasureRange: "Reference-song range",
  toolSeconds: "{value} s",
  toolPercent: "{value} %",
  toolShareOfEnergy: "{pct}% of the song's energy",
  toolAgain: "Split another song",
  toolMoreOptions: "More options",
  toolMoreHint: "Stem count is the only setting that changes what you get back.",
  toolErrorDecode: "That file could not be read as audio. Try an MP3, WAV, M4A or OGG file.",
  // The engine's 20-second decode deadline: the device could not keep up, so the visitor can retry.
  toolErrorDecodeSlow: "Decoding took too long on this device. Try a shorter or smaller file, or retry.",
  toolTryAgain: "Try again",
  toolErrorTooLong: "That song is {minutes} minutes long. The free split stops at 8 minutes; trim it, or use a cloud split on a paid plan — Maker takes songs up to 20 minutes, Studio up to 30.",
  toolErrorGeneric: "The split stopped before it finished. Try again, or pick a shorter file.",
  toolErrorNotReady: "Add a song first, then press Split this song.",
  toolResultTitle: "Your stems",
  toolTrySample: "Try it on a sample song",
  toolSampleLoading: "Loading the sample song…",
  toolSampleError: "The sample song could not be loaded. Check your connection and try again.",
  toolFeedbackInvite: "This split just ran on your own device. If it gave you the stems you needed, we would like to hear it — every note on this page comes from a real run like yours.",
  toolFeedbackCta: "Tell us how it went",

  // ---- pricing ------------------------------------------------------------
  pricingMonthly: "Monthly",
  pricingYearly: "Yearly",
  pricingYearlyNote: "Billed once a year · two months free",
  pricingPerMonth: "{price} a month",
  pricingPerYear: "{price} a year",
  planRegularPrice: "Regular price",

  // ---- contact form -------------------------------------------------------
  contactFormTitle: "Send a message",
  contactEmailLabel: "Your email",
  contactMessageLabel: "Your message",
  contactMessagePlaceholder: "What happened, and what you expected instead.",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Stored. Your message is in, and a reply comes to the address you gave.",
  contactFailed: "The message was not stored. Try again in a moment.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt", "zh"). */
const translations: Record<string, Partial<UiStrings>> = {
  zh: {
    toolModelProgress: "正在下载 AI 模型 — 约 {total} MB 中的 {percent}%。",
    toolModelSlow: "仍在下载 AI 模型。网络较慢时可能需要几分钟。",
    toolModelTimeout: "AI 模型下载耗时过长。请检查网络后重试，或改用无需下载的即时 DSP 模式。",
    toolModelRetry: "重试下载模型",
    toolModelLiveLoading: "正在加载 AI 模型，已下载 {percent}%。",
    toolModelLiveTimeout: "AI 模型下载超时。请重试，或改用即时 DSP 模式。",
  },
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLong, { minutes: 12 }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
