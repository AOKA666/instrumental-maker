import { build } from "esbuild";
import assert from "node:assert/strict";
const bundle = await build({entryPoints:["lib/split/engine.ts"],bundle:true,write:false,format:"esm",platform:"node"});
const { separate } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
// Independent test signals: moving centre harmonics and periodic gated tones.
for (const width of [0, 0.65]) {
  const n = 44100 * 10;
  const [left,right,voice,bed] = Array.from({length:4},()=>new Float32Array(n));
  let phase = 0;
  for (let i=0;i<n;i++) {
    const t=i/44100, a=2*Math.PI*t;
    phase += 2*Math.PI*(295+74*Math.sin(a*0.37)+6*Math.sin(a*5))/44100;
    voice[i]=0.18*(Math.sin(phase)+0.45*Math.sin(2*phase));
    const pulse = 0.32*Math.exp(-6*(t%1))*Math.sin(813*a);
    const side = width*0.22*Math.sin(157*a);
    bed[i]=pulse + 0.12*Math.sin(475*a) + side;
    left[i]=voice[i]+bed[i];
    right[i]=left[i]-2*side;
  }
  const {channels:[ins,,voc]}=await separate(left,right,{stems:"2"});
  function score(ref,estimate) {
    let power=0,error=0;
    for(let i=0;i<n;i++){power+=ref[i]**2;error+=(ref[i]-estimate[i])**2;}
    return 10*Math.log10(power/error);
  }
  const v=score(voice,voc), b=score(bed,ins);
  console.log({width,vocalSDR:v,backingSDR:b});
  assert.ok(v>0 && b>0);
}
