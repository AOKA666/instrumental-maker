// Page-side fallback bundle (dist/runtime/mp3-page.js).
//
// Only loaded when the split worker could not boot in this browser, so the
// stems were separated on the main thread and the page has to encode MP3
// itself before it shows the lanes. Publishing encodeMp3 on window keeps the
// page's lazy import simple: a script tag, one global, no module graph.
import { encodeMp3 } from "./mp3";

(globalThis as unknown as { __splitEncodeMp3?: typeof encodeMp3 }).__splitEncodeMp3 = encodeMp3;
