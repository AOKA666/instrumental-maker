// Precomputed-table FFT & mixed-radix 5x1024 FFT (N=5120) for UVR MDX-Net and HTDemucs.
// Zero per-frame TypedArray allocations so STFT/iSTFT is ~4-5x faster than naive bitReverse JS FFT.

const radix2Cache = new Map();

function getRadix2Tables(n) {
  let entry = radix2Cache.get(n);
  if (entry) return entry;
  const bits = Math.round(Math.log2(n));
  const bitRev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }
  const half = n >> 1;
  const fCos = new Float32Array(half);
  const fSin = new Float32Array(half);
  const iCos = new Float32Array(half);
  const iSin = new Float32Array(half);
  const twoPiOverN = (2 * Math.PI) / n;
  for (let k = 0; k < half; k++) {
    const a = twoPiOverN * k;
    const c = Math.cos(a);
    const s = Math.sin(a);
    fCos[k] = c;
    fSin[k] = -s;
    iCos[k] = c;
    iSin[k] = s;
  }
  entry = { bitRev, fCos, fSin, iCos, iSin };
  radix2Cache.set(n, entry);
  return entry;
}

/** Out-of-place radix-2 real-input FFT into (reOut, imOut). */
export function fftRealRadix2(reOut, imOut, realIn, n) {
  const { bitRev, fCos, fSin } = getRadix2Tables(n);
  for (let i = 0; i < n; i++) {
    reOut[i] = realIn[bitRev[i]];
    imOut[i] = 0;
  }
  butterflyRadix2(reOut, imOut, n, fCos, fSin);
}

/** Out-of-place radix-2 complex FFT/IFFT into (reOut, imOut). */
export function fftComplexRadix2(reOut, imOut, reIn, imIn, n, inverse) {
  const { bitRev, fCos, fSin, iCos, iSin } = getRadix2Tables(n);
  for (let i = 0; i < n; i++) {
    const j = bitRev[i];
    reOut[i] = reIn[j];
    imOut[i] = imIn[j];
  }
  butterflyRadix2(reOut, imOut, n, inverse ? iCos : fCos, inverse ? iSin : fSin);
  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      reOut[i] *= invN;
      imOut[i] *= invN;
    }
  }
}

function butterflyRadix2(re, im, n, cosT, sinT) {
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0; j < half; j++) {
        const k = j * step;
        const wRe = cosT[k];
        const wIm = sinT[k];
        const i1 = i + j;
        const i2 = i1 + half;
        const r2 = re[i2];
        const m2 = im[i2];
        const tRe = r2 * wRe - m2 * wIm;
        const tIm = r2 * wIm + m2 * wRe;
        const r1 = re[i1];
        const m1 = im[i1];
        re[i1] = r1 + tRe;
        im[i1] = m1 + tIm;
        re[i2] = r1 - tRe;
        im[i2] = m1 - tIm;
      }
    }
  }
}

// ---- Mixed-radix N = 5 * 1024 = 5120 FFT for UVR-MDX-NET-Inst_HQ_4 --------

const N5120 = 5120;
const M1024 = 1024;
const C5_1 = Math.cos((2 * Math.PI) / 5);
const S5_1 = Math.sin((2 * Math.PI) / 5);
const C5_2 = Math.cos((4 * Math.PI) / 5);
const S5_2 = Math.sin((4 * Math.PI) / 5);

let tables5120 = null;

function getTables5120() {
  if (tables5120) return tables5120;
  // Twiddles W_5120^{r * k} for r = 1..4, k = 0..1023
  const fCos = new Float32Array(4 * M1024);
  const fSin = new Float32Array(4 * M1024);
  const twoPiOverN = (2 * Math.PI) / N5120;
  for (let r = 1; r <= 4; r++) {
    const off = (r - 1) * M1024;
    for (let k = 0; k < M1024; k++) {
      const a = twoPiOverN * r * k;
      fCos[off + k] = Math.cos(a);
      fSin[off + k] = -Math.sin(a);
    }
  }
  const subRe = Array.from({ length: 5 }, () => new Float32Array(M1024));
  const subIm = Array.from({ length: 5 }, () => new Float32Array(M1024));
  const tmpRe = new Float32Array(M1024);
  const tmpIm = new Float32Array(M1024);
  tables5120 = { fCos, fSin, subRe, subIm, tmpRe, tmpIm };
  return tables5120;
}

/** 5120-point real-input forward FFT into (reOut, imOut) of length 5120 (at least 2561 bins valid). */
export function fft5120Real(reOut, imOut, realIn) {
  const { fCos, fSin, subRe, subIm, tmpRe } = getTables5120();
  for (let r = 0; r < 5; r++) {
    for (let m = 0; m < M1024; m++) tmpRe[m] = realIn[m * 5 + r];
    fftRealRadix2(subRe[r], subIm[r], tmpRe, M1024);
  }
  combineRadix5(reOut, imOut, subRe, subIm, fCos, fSin, false);
}

/** 5120-point complex inverse FFT into (reOut, imOut), divided by 5120. */
export function ifft5120Complex(reOut, imOut, reIn, imIn) {
  const { fCos, fSin, subRe, subIm, tmpRe, tmpIm } = getTables5120();
  const { bitRev, iCos, iSin } = getRadix2Tables(M1024);
  for (let r = 0; r < 5; r++) {
    for (let m = 0; m < M1024; m++) {
      const src = m * 5 + r;
      tmpRe[m] = reIn[src];
      tmpIm[m] = imIn[src];
    }
    const sr = subRe[r];
    const si = subIm[r];
    for (let i = 0; i < M1024; i++) {
      const j = bitRev[i];
      sr[i] = tmpRe[j];
      si[i] = tmpIm[j];
    }
    butterflyRadix2(sr, si, M1024, iCos, iSin);
  }
  combineRadix5(reOut, imOut, subRe, subIm, fCos, fSin, true);
  const invN = 1 / N5120;
  for (let i = 0; i < N5120; i++) {
    reOut[i] *= invN;
    imOut[i] *= invN;
  }
}

function combineRadix5(reOut, imOut, subRe, subIm, fCos, fSin, inverse) {
  const sSign = inverse ? -1 : 1;
  // W_5^1 = (C5_1, -sSign * S5_1), W_5^2 = (C5_2, -sSign * S5_2)
  const s1 = -sSign * S5_1;
  const s2 = -sSign * S5_2;
  const r0Arr = subRe[0], i0Arr = subIm[0];
  const r1Arr = subRe[1], i1Arr = subIm[1];
  const r2Arr = subRe[2], i2Arr = subIm[2];
  const r3Arr = subRe[3], i3Arr = subIm[3];
  const r4Arr = subRe[4], i4Arr = subIm[4];

  for (let k = 0; k < M1024; k++) {
    const a0r = r0Arr[k];
    const a0i = i0Arr[k];

    const c1 = fCos[k];
    const w1 = inverse ? -fSin[k] : fSin[k];
    const a1r = r1Arr[k] * c1 - i1Arr[k] * w1;
    const a1i = r1Arr[k] * w1 + i1Arr[k] * c1;

    const c2 = fCos[M1024 + k];
    const w2 = inverse ? -fSin[M1024 + k] : fSin[M1024 + k];
    const a2r = r2Arr[k] * c2 - i2Arr[k] * w2;
    const a2i = r2Arr[k] * w2 + i2Arr[k] * c2;

    const c3 = fCos[2 * M1024 + k];
    const w3 = inverse ? -fSin[2 * M1024 + k] : fSin[2 * M1024 + k];
    const a3r = r3Arr[k] * c3 - i3Arr[k] * w3;
    const a3i = r3Arr[k] * w3 + i3Arr[k] * c3;

    const c4 = fCos[3 * M1024 + k];
    const w4 = inverse ? -fSin[3 * M1024 + k] : fSin[3 * M1024 + k];
    const a4r = r4Arr[k] * c4 - i4Arr[k] * w4;
    const a4i = r4Arr[k] * w4 + i4Arr[k] * c4;

    // 5-point DFT using conjugate-pair symmetry
    const t1r = a1r + a4r;
    const t1i = a1i + a4i;
    const t2r = a2r + a3r;
    const t2i = a2i + a3i;
    const d1r = a1r - a4r;
    const d1i = a1i - a4i;
    const d2r = a2r - a3r;
    const d2i = a2i - a3i;

    reOut[k] = a0r + t1r + t2r;
    imOut[k] = a0i + t1i + t2i;

    const m1r = a0r + C5_1 * t1r + C5_2 * t2r;
    const m1i = a0i + C5_1 * t1i + C5_2 * t2i;
    const n1r = -(s1 * d1i + s2 * d2i);
    const n1i = s1 * d1r + s2 * d2r;

    reOut[k + M1024] = m1r + n1r;
    imOut[k + M1024] = m1i + n1i;
    reOut[k + 4 * M1024] = m1r - n1r;
    imOut[k + 4 * M1024] = m1i - n1i;

    const m2r = a0r + C5_2 * t1r + C5_1 * t2r;
    const m2i = a0i + C5_2 * t1i + C5_1 * t2i;
    const n2r = -(s2 * d1i - s1 * d2i);
    const n2i = s2 * d1r - s1 * d2r;

    reOut[k + 2 * M1024] = m2r + n2r;
    imOut[k + 2 * M1024] = m2i + n2i;
    reOut[k + 3 * M1024] = m2r - n2r;
    imOut[k + 3 * M1024] = m2i - n2i;
  }
}

export function periodicHann(size) {
  const win = new Float32Array(size);
  const factor = (2 * Math.PI) / size;
  for (let i = 0; i < size; i++) win[i] = 0.5 * (1 - Math.cos(factor * i));
  return win;
}

export function reflectPad(signal, padLeft, padRight) {
  const len = signal.length;
  const out = new Float32Array(padLeft + len + padRight);
  for (let i = 0; i < padLeft; i++) {
    out[i] = signal[Math.min(padLeft - i, len - 1)];
  }
  out.set(signal, padLeft);
  for (let i = 0; i < padRight; i++) {
    out[padLeft + len + i] = signal[Math.max(0, len - 2 - i)];
  }
  return out;
}
