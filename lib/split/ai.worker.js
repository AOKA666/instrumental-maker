import * as ort from "./ort.webgpu.min.mjs";
import { DemucsProcessor, CONSTANTS } from "demucs-web";
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL(".", self.location.href).href;

async function run({left,right,stems,cpu}) {
  const model = new Uint8Array(180534758);
  for (let pos=0; pos<model.length; pos+=21000000) {
    const response = await fetch("./"+pos+".bin",{cache:"force-cache"});
    if (!response.ok) throw Error("Model download failed");
    const part = new Uint8Array(await response.arrayBuffer());
    if (part.length !== Math.min(21000000,model.length-pos)) throw Error("Incomplete model");
    model.set(part,pos);
    postMessage({frac:0.18*(pos+part.length)/model.length});
  }
  const stride = Math.floor(CONSTANTS.TRAINING_SAMPLES*(1-CONSTANTS.SEGMENT_OVERLAP));
  const processor = new DemucsProcessor({
    ort, sessionOptions:{executionProviders:cpu || !navigator.gpu ? ["wasm"] : ["webgpu","wasm"]},
    onProgress:({currentSegment})=>postMessage({frac:0.2+0.75*currentSegment/Math.ceil(left.length/stride)})
  });
  await processor.loadModel(model.buffer);
  postMessage({frac:0.2});
  const result = await processor.separate(left,right);
  const v = result.vocals;
  const names = stems==="2" ? ["instrumental","vocals"] : ["vocals","drums","bass","other"];
  if (stems==="2") {
    for(let i=0;i<left.length;i++){
      left[i]-=v.left[i];
      right[i]-=v.right[i];
    }
    result.instrumental={left,right};
  }
  const channels=names.flatMap(key=>[result[key].left,result[key].right]);
  for(const channel of channels) if(!channel.every(Number.isFinite)) throw Error("Invalid audio");
  postMessage({names,channels,sampleRate:44100},channels.map(c=>c.buffer));
}
self.onmessage = ({data})=>run(data).catch(e=>postMessage({error:String(e)}));
