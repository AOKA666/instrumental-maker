// The fact-sheet sentence for where the file goes, rendered word for word on
// / (tool aside) and /pricing/ (plans section). One value on purpose: the free
// on-device split never sends the audio anywhere, and only the paid cloud
// split sends the file to the site's server — the flat "nothing is uploaded"
// line is replaced, not spread. lib/ui-strings.ts is platform-fixed this run
// and its privacyNote still carries that retired flat line, so both pages
// import this constant instead.
export const privacyFact =
  "Runs on your own device: the audio file is never sent anywhere on the free path. The paid cloud lane sends the file to the site's server.";
