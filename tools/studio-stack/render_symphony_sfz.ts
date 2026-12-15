import { applyStereoSpaceReverb } from "../../packages/sfx-foley/src/convolutionReverb.ts";
import { applyPeakingEq2InPlace } from "../../packages/sfx-foley/src/music/engine/fx/triChorus.ts";
import { fftRadix2InPlace } from "../../packages/sfx-foley/src/music/engine/inst/wavetableBank.ts";
/**
 * Rain holds grief, then lets go.
 * Glass droplets, brush_swatter and clutch_ratchet_click wipers, solo violin above strings.
 * Chamber climax at 21.835 s (D5 swell), then a descent into rain.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildAssetPullSheet } from '../../packages/asset-vault/src/index.ts';
import { sin, cos, Xoshiro128 } from '../../packages/contracts/src/index.ts';
import { encodeSmf, type SmfEvent } from '../../packages/studio-app/src/music/midi/smfCodec.ts';
import { measureIntegratedLufs, measureTruePeakDbTp, truePeakLimit } from '../../packages/sfx-foley/src/cinemaMixer.ts';
import { encodeWav24Stereo } from '../../packages/sfx-foley/src/music/engine/graph/wav24.ts';
import { decodeWav, renderAcousticSightPlate } from '../sakugra-gate/src/acousticSight.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const sr = 48000, frames = 34 * sr, tau = 2 * Math.PI;
const bus = () => ({ left: new Float32Array(frames), right: new Float32Array(frames) });
type Bus = ReturnType<typeof bus>;
type Note = [start: number, duration: number, key: number, velocity: number];
const solo: Note[] = [
  [5.8,1.7,69,68],[7.4,2,65,62],[10.1,1.6,70,78],[11.6,1.4,69,72],[12.9,1.9,64,66],
  [16,1.8,67,66],[17.7,2.3,70,72],[20.9,1.7,74,88],[22.5,1.4,72,82],[23.8,1.3,70,76],
  [25,1.9,69,70],[27.5,1.6,65,58],[29,2.7,62,44],
];
const chords = [
  [5.4,4.2,38,57,65],[9.6,5.2,46,53,62],[14.8,5.6,43,58,62],
  [20.5,6,45,52,60],[26.6,5.2,38,57,65],
];
const names = ['violin','cello','viola','violins'];
const parts = [solo, ...[0,1,2].map(v => chords.map(([t,d,...keys], i): Note => {
  const delay = [0, .013, .026][v];
  return [t+delay,d-delay-.04,keys[v],[48,56,54,62,46][i]-v*5];
}))];
const cuts = [0,6.5,13.5,19.5,26.5,30.5];
const marker = (t: number) => ({ seconds: +t.toFixed(6), frame: Math.round(Math.round(t*1e6)*30/1e6) });
const markers = {
  fps: 30, durationSec: 34, wiperPeriodSec: 2.4,
  wiperSweeps: Array.from({length:14}, (_,i) => marker((85+240*i)/100)),
  shotCuts: cuts.map(marker), violinSwellPeaks: solo.map(([t,d]) => marker(t+.55*d)),
};

// Integrate the conductor clock so picture anchors survive tempo changes.
const division = 9600;
const meta = (tick:number,type:number,...data:number[]): SmfEvent =>
  ({kind:'meta',tick,type,data:Uint8Array.from(data)});
const conductor = [meta(0,0x59,255,1)];
const clock = [{t:0,tick:0,us:0}];
for (let i=0; i<41; i++) {
  const us = Math.round(835000 + 18000*sin(i*.67) - 9000*sin(i*.31));
  const prev = clock[i];
  const point = {t:prev.t+prev.us/1e6,tick:i*division,us};
  clock.push(point);
  conductor.push(meta(point.tick,0x51,us>>16,us>>8,us));
}
function tick(t:number) {
  const p = clock.findLast(p => p.t<=t)!;
  return p.tick+Math.round((t-p.t)*division*1e6/p.us);
}
const end = meta(tick(34),0x2f);
conductor.push(end);
function track(part:number, channel:number) {
  const events: SmfEvent[] = [meta(0,3,...Buffer.from(names[part]))];
  function send(t:number,status:number,...data:number[]) {
    events.push({kind:'channel',tick:tick(t),status:status+channel,data:Uint8Array.from(data)});
  }
  send(0,192,[40,42,41,48][part]);
  for (const [t,d,key,v] of parts[part]) {
    send(t,176,1,v-18);
    send(t,176,11,38);
    send(t,144,key,v);
    for(let j=1;j<=18;j++) {
      const x=j/20;
      send(t+d*x,176,1,Math.round(v-18+24*arch(x)));
      send(t+d*x,176,11,Math.round(38+84*arch(x)));
    }
    send(t+d,128,key,0);
  }
  return [...events.sort((a,b)=>a.tick-b.tick),end];
}
function arch(x:number) {
  return sin(Math.PI*.5*Math.min(x/.55,(1-x)/.45));
}
export function scoreMidi(part?:number) {
  const tracks = part===undefined ? parts.map((_,i)=>track(i,i)) : [track(part,0)];
  return encodeSmf({format:1,division,tracks:[conductor,...tracks]});
}

function bowed(part:number) {
  const out = bus();
  const rng = new Xoshiro128(88312+part);
  for(const [t,d,key,v] of parts[part]) {
    const step = tau*440*2**((key-69)/12)/sr;
    for(const detune of part ? [-.002,.002] : [0]) {
      let phase=0, vibrato=0;
      for(let j=0;j<Math.round(d*sr);j++) {
        const i=Math.round(t*sr)+j, x=j/(d*sr), swell=arch(x);
        vibrato += tau*(5.1+.3*swell)/sr;
        phase += step*(1+detune+.004*swell*sin(vibrato));
        if(phase>tau) phase-=tau;
        const pressure=.4+.6*swell;
        const bow = sin(phase)+(part===1?.42:1)*pressure*(.47*sin(2*phase)+.32*sin(3*phase)+
          .21*sin(4*phase)+.15*sin(5*phase)+.09*sin(7*phase)+.035*sin(11*phase));
        const y=(bow+.012*(rng.nextFloat()-.5))*swell*(v/90)**2*.24;
        out.left[i]+=y;
        out.right[i]+=y;
      }
    }
  }
  return out;
}

function sampleStem(out:string, part:number, sf2?:string) {
  const dir=join(root,'vault/music/sfz/vsco2_ce');
  const candidates=existsSync(dir) ? readdirSync(dir,{recursive:true,encoding:'utf8'})
    .filter(p=>p.toLowerCase().endsWith('.sfz') && p.toLowerCase().includes(names[part].replace(/s$/,'')))
    .sort() : [];
  const rank=(p:string)=> Number(/sustain|sus|arco/i.test(p))*4+
    Number(part===0 ? /solo/i.test(p) : /section|ensemble/i.test(p))*2-Number(/pizz|stac|trem/i.test(p))*8;
  const patch=candidates.sort((a,b)=>rank(b)-rank(a))[0];
  const midi=join(out,names[part]+'.mid'), wav=join(out,names[part]+'.render.wav');
  writeFileSync(midi,scoreMidi(part));
  const commands:string[][]=[];
  if(patch) for(const exe of ['sfizz_render','sfizz-render'])
    commands.push([exe,'--sfz',join(dir,patch),'--midi',midi,'--wav',wav,'--samplerate','48000']);
  if(sf2 && existsSync(sf2)) commands.push(['fluidsynth','-ni','-R','0','-C','0','-r','48000','-O','s24','-F',wav,sf2,midi]);
  for(const [exe,...args] of commands) {
    try {
      const result=spawnSync(exe,args,{timeout:90000});
      if(result.status!==0) continue;
      const audio=decodeWav(readFileSync(wav));
      if(audio.sampleRate!==sr || audio.left.length<31*sr || !audio.left.some(x=>Math.abs(x)>.00001)) continue;
      const stem=bus();
      stem.left.set(audio.left.subarray(0,frames));
      stem.right.set((audio.right??audio.left).subarray(0,frames));
      return {stem,engine:exe};
    } catch(error) {
      console.warn(exe,error);
    } finally { rmSync(wav,{force:true}); }
  }
  return {stem:bowed(part),engine:'bowed-dsp'};
}

function weather() {
  const sheet=buildAssetPullSheet(['foley:clutch_ratchet_click','foley:brush_swatter'].map(need=>({need})));
  if(!sheet.ok) throw Error('Missing wiper foley');
  const index=JSON.parse(readFileSync(join(root,'vault/index.json'),'utf8'));
  const [click,brush]=sheet.vault_hits.map(({assetId})=>{
    const asset=index.assets.find((a:{id:string})=>a.id===assetId);
    const bytes=readFileSync(join(root,asset.path));
    if(asset.zero_ai_attestation.ai_generated_samples!==0 ||
      createHash('sha256').update(bytes).digest('hex')!==asset.sha256) throw Error('Unverified '+assetId);
    const sound=decodeWav(bytes);
    if(sound.sampleRate!==sr) throw Error('Wrong foley rate');
    return sound.left;
  });
  const out=bus(), rng=new Xoshiro128(0x202612);
  const rand=()=>rng.nextFloat();
  const shot=(t:number)=>cuts.findLastIndex(c=>t>=c);
  for(const side of [out.left,out.right]) {
    let wash=0, road=0, perspective=1;
    for(let i=0;i<frames;i++) {
      const t=i/sr, s=shot(t);
      perspective+=.00025*([1,1.5,.25,1,1.5,1][s]-perspective);
      wash+=(2*rand()-1-wash)*(.23*perspective);
      road+=.018*(wash-road);
      side[i]=(.090*wash+.042*road)*perspective*(1+.18*sin(1.3*t));
    }
  }
  for(let k=0;k<1550;k++) {
    const t=rand()*33.85, start=Math.round(t*sr), type=rand(), pan=.02+.96*rand();
    const glass=type<.68, roof=!glass && type<.88;
    const amp=2*(glass?.145:roof?.125:.095)*(.3+.7*rand())*[1,.72,.1,1,.72,1][shot(t)];
    const hz=glass?3400+8800*rand():roof?340+680*rand():1600+2400*rand();
    const decay=sr*(glass?.0022+.0048*rand():.0065+.012*rand());
    const radius=Math.exp(-Math.PI*hz/(sr*(glass?2.8:2)));
    const a=2*radius*cos(tau*hz/sr), l=amp*cos(pan*tau/4), r=amp*sin(pan*tau/4);
    let y=0,z=0;
    for(let j=0;j<5.2*decay;j++) {
      const next=a*y-radius*radius*z+(1-radius)*(2*rand()-1);
      const drop=(next-z)*Math.min(1,j/22)*Math.exp(-j/decay);
      z=y; y=next;
      out.left[start+j]+=l*drop;
      out.right[start+j]+=r*drop;
    }
  }
  for(const {seconds:t} of markers.wiperSweeps) {
    const gain=[1,.25,.12,1,.25,1][shot(t)];
    function place(src:Float32Array,offset:number,l:number,r:number,n=src.length) {
      const start=Math.round((t+offset)*sr);
      for(let j=0;j<n;j++) {
        const y=src[j]*gain*Math.min(1,(n-j)/240);
        out.left[start+j]+=y*l;
        out.right[start+j]+=y*r;
      }
    }
    place(click,0,.11,.08,864);
    place(brush,.04,.13,.07);
    place(brush,.62,.07,.12);
    place(click,1.08,.095,.072,864);
  }
  for(const side of [out.left,out.right]) {
    const samples=Float64Array.from(side);
    applyPeakingEq2InPlace(samples,600,2/3,-12,sr);
    applyPeakingEq2InPlace(samples,4500,1,4,sr);
    side.set(samples);
  }
  return out;
}

function monoBass({left,right}:Bus) {
  const n=2**Math.ceil(Math.log2(frames));
  const re=new Float64Array(n), im=new Float64Array(n);
  for(let i=0;i<frames;i++) re[i]=(left[i]-right[i])*.5;
  fftRadix2InPlace(re,im,false);
  for(let k=0;k<n;k++) {
    const hz=Math.min(k,n-k)*sr/n;
    const gain=Math.min(1,Math.max(0,(hz-145)/60));
    re[k]*=gain;
    im[k]*=gain;
  }
  fftRadix2InPlace(re,im,true);
  for(let i=0;i<frames;i++) {
    const mid=(left[i]+right[i])*.5;
    left[i]=mid+re[i]/n;
    right[i]=mid-re[i]/n;
  }
}

export function renderSymphony(out:string, options:{sf2?:string; dspOnly?:boolean}={}) {
  const mix=weather(), orchestra=bus();
  mkdirSync(out,{recursive:true});
  const save=(file:string,data:Uint8Array|string)=>writeFileSync(join(out,file),data);
  save('score.mid',scoreMidi());
  save('beat_markers.json',JSON.stringify(markers,null,2));
  const engines=parts.map((_,p)=>{
    const {stem,engine}=options.dspOnly ? {stem:bowed(p),engine:"bowed-dsp"} : sampleStem(out,p,options.sf2);
    save(names[p]+'.wav',encodeWav24Stereo(stem.left,stem.right,sr));
    const pan=[-.12,.35,-.45,.54][p];
    const gain=10**(([-23,-21,-33,-34][p]-measureIntegratedLufs(stem.left,stem.right,sr))/20);
    for(let i=0;i<frames;i++) {
      orchestra.left[i]+=stem.left[i]*gain*(1-pan);
      orchestra.right[i]+=stem.right[i]*gain*(1+pan);
    }
    return engine;
  });
  const hall=applyStereoSpaceReverb(orchestra.left,orchestra.right,'vast_sanctuary',.4,sr,{preDelayMs:32});
  for(let i=0;i<frames;i++) {
    const fade=Math.min(1,i/960,(frames-1-i)/4800);
    const tail=Math.max(0,Math.min(1,(32*sr-i)/(.3*sr)));
    mix.left[i]=fade*(mix.left[i]+tail*hall.left[i]);
    mix.right[i]=fade*(mix.right[i]+tail*hall.right[i]);
  }
  monoBass(mix);
  const gain=10**((-15-measureIntegratedLufs(mix.left,mix.right,sr))/20);
  for(const ch of [mix.left,mix.right]) for(let i=0;i<frames;i++) ch[i]*=gain;
  const master=truePeakLimit(mix.left,mix.right,-1.65,sr);
  const wav=encodeWav24Stereo(master.left,master.right,sr);
  save('symphony.wav',wav);
  const plate=renderAcousticSightPlate(wav,{profile:'ambient_chamber',title:'Driving Home | D minor'});
  save('acoustic_sight_plate.png',plate.png);
  const report={...plate.report,truePeakDbTp:measureTruePeakDbTp(master.left,master.right),engines,ai_generated_samples:0};
  save('gate9_report.json',JSON.stringify(report,null,2));
  return report;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const arg=(flag:string)=>process.argv.includes(flag)?process.argv[process.argv.indexOf(flag)+1]:undefined;
  const report=renderSymphony(arg('--out')??join(here,'out'),{sf2:arg('--sf2')??process.env.SF2});
  console.log(report.integratedLufs,report.truePeakDbTp,report.lraLu,report.failures,report.engines);
}
