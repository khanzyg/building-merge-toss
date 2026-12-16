// Node 22+: deterministic run of the real input, timer, fever, special and physics logic.
// QuickJS test DOM only; skip pixels, not game rules. Never imported by the game.
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const fixture = read('test/headless_test.py');
const extract = name => fixture.split(name+' = r"""')[1].split('"""')[0];
const files = JSON.parse(fixture.split('MODULES = ')[1].split(']')[0].replace(/,\s*$/, '') + ']');
const code = files.map(read).join('\n').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const run = new Function('seed','seconds','speed','height','tuning','width',`
var console = {log(){},warn(){},error(){}};
var __SEARCH='?ab='+seconds;
${extract('PRELUDE').replace('var window = this;', 'var window = {};')}
var setTimeout = window.setTimeout, clearTimeout = window.clearTimeout, requestAnimationFrame = window.requestAnimationFrame;
Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
__stageEl.clientHeight = height;
__stageEl.clientWidth = width;
${code}
${extract('DRIVER')}
if (tuning) {
  DROP_TIERS[0].pool = tuning.pool;
  for (const bonus of TIME_ATTACK.bonuses) bonus.sec=tuning.seconds;
}
render = () => {};
let nextDrop=0, peak=0;
for(let f=0; f<60*240 && !S.won && !S.timeUp && !world.gameOver; f++){
  if(f>=nextDrop){
    // Aim at the uppermost accessible match, or the deepest gap.
    const r=LEVELS[S.current].r;
    let best=-Infinity, x0=W/2;
    for(let x=r+4;x<=W-r-4;x+=6){
      let y=H-r, target;
      for(const b of world.bodies){
        const d=(r+b.r)**2-(b.x-x)**2;
        if(d<=0) continue;
        const top=b.y-Math.sqrt(d);
        if(top<y){y=top;target=b}
      }
      const score=target && target.level===S.current && !S.rockIncoming ?
        H*3-y-4*Math.abs(target.x-x) : y-Math.abs(x-W/2)*0.02;
      if(score>best){best=score;x0=x}
    }
    dropAt(x0/W);
    nextDrop+=60/speed;
  }
  __frame();
  peak=Math.max(peak,S.asset);
}
if(__errors.length || !S.drops || (!S.won&&!S.timeUp&&!world.gameOver)) throw Error('simulation failed: '+__errors);
return { peak, win:S.won, over:world.gameOver && !S.timeUp, drops:S.drops };
`);
const n=Number(process.argv[2]||20), h=Number(process.argv[3]||540);
const tuning=process.argv[4]?JSON.parse(process.argv[4]):null;
const width=Number(process.argv[5] || 390);
if (tuning) console.log('temporary override',tuning);
console.log(width+'x' +h, 'N='+n, 'paired seeds 1..N, 60 simulator frames/sec; peak in 100M KRW');
for(const speed of [0.7,1,1.2]) for(const sec of [60,90]){
  const rows=Array.from({length:n},(_,i)=>run(i+1,sec,speed,h,tuning,width)).sort((a,b)=>a.peak-b.peak);
  const pct=f=>(rows.filter(f).length/n*100).toFixed(1)+'%';
  const q=[.1,.5,.9].map(p=>(rows[Math.ceil(p*n)-1].peak/1e8).toFixed(2));
  console.log(speed,sec,'p10/50/90:',q.join('/'),'10억',pct(x=>x.peak>=1e9),'30억',pct(x=>x.peak>=3e9),'100억 자산',pct(x=>x.peak>=1e10),'Lv9',pct(x=>x.win),'위험선',pct(x=>x.over));
}
