// MP3 export via the maintained lamejs fork. Encoding a full song takes a
// little while, so it runs lazily when the visitor clicks the MP3 link, with
// progress fed back through onProgress.
type LameModule = {
  Mp3Encoder: new (channels: number, sampleRate: number, kbps: number) => {
    encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
    flush(): Int8Array;
  };
};

let lamePromise: Promise<LameModule> | null = null;
async function loadLame(): Promise<LameModule> {
  if (!lamePromise) {
    lamePromise = import("@breezystack/lamejs").then((mod: unknown) => {
      const lib = mod as { Mp3Encoder?: LameModule["Mp3Encoder"]; default?: LameModule };
      const encoder = lib.Mp3Encoder ?? lib.default?.Mp3Encoder;
      if (!encoder) throw new Error("mp3 encoder unavailable");
      return { Mp3Encoder: encoder };
    });
  }
  return lamePromise;
}

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    let s = input[i];
    s = s < -1 ? -1 : s > 1 ? 1 : s;
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export async function encodeMp3(
  channels: Float32Array[],
  sampleRate: number,
  kbps = 192,
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  const { Mp3Encoder } = await loadLame();
  const encoder = new Mp3Encoder(channels.length, sampleRate, kbps);
  const left = floatToInt16(channels[0]);
  const right = channels.length > 1 ? floatToInt16(channels[1]) : left;
  const chunk = 1152 * 20;
  const parts: Uint8Array[] = [];
  for (let i = 0; i < left.length; i += chunk) {
    const l = left.subarray(i, Math.min(i + chunk, left.length));
    const r = right.subarray(i, Math.min(i + chunk, right.length));
    const encoded = channels.length > 1 ? encoder.encodeBuffer(l, r) : encoder.encodeBuffer(l);
    if (encoded.length > 0) parts.push(new Uint8Array(encoded.buffer.slice(0, encoded.length)));
    if ((i / chunk) % 8 === 0) {
      onProgress?.(i / left.length);
      // yield so the page stays responsive; MessageChannel is not throttled
      // the way timers are in hidden or loaded pages
      await new Promise<void>((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          ch.port1.close();
          resolve();
        };
        ch.port2.postMessage(0);
      });
    }
  }
  const tail = encoder.flush();
  if (tail.length > 0) parts.push(new Uint8Array(tail.buffer.slice(0, tail.length)));
  onProgress?.(1);
  return new Blob(parts as BlobPart[], { type: "audio/mpeg" });
}
