// Audio decoding, resampling and export helpers for the on-device splitter.
// Everything here runs in the visitor's browser; no audio leaves the device.
export const TARGET_RATE = 44100;

export type DecodedSong = {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
  name: string;
};

/** Decode any browser-supported audio file to 44.1 kHz stereo Float32 planes. */
export async function decodeToStereo44k(file: File): Promise<DecodedSong> {
  const ctx = new AudioContext();
  try {
    const raw = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(raw);
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
    const offline = new OfflineAudioContext(2, frames, TARGET_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    const left = new Float32Array(rendered.getChannelData(0));
    const rightRaw = rendered.getChannelData(1);
    const right = new Float32Array(rightRaw);
    return {
      left,
      right,
      sampleRate: TARGET_RATE,
      duration: frames / TARGET_RATE,
      name: file.name,
    };
  } finally {
    void ctx.close();
  }
}

export const AUDIO_EXTENSIONS = [
  ".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".aiff", ".aif", ".wma", ".alac",
];

/** Cheap pre-check before attempting a decode; the decoder is the real gate. */
export function looksLikeAudio(file: File): boolean {
  if (file.type && file.type.startsWith("audio/")) return true;
  const name = file.name.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function writeString(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** Encode float planes (-1..1) as a 16-bit PCM RIFF/WAVE file. */
export function encodeWav16(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const len = channels[0].length;
  const blockAlign = numCh * 2;
  const dataSize = len * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = channels[c][i];
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Base name without extension, safe for downloads ("Song - vocals"). */
export function stemFileName(source: string, stem: string, ext: string): string {
  const base = source.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, " ").trim() || "song";
  return `${base} - ${stem}.${ext}`;
}
