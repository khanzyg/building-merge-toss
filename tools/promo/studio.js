// Appended only to the in-memory test fixture, never to the game module on disk.
window.studio = {
  ready: () => LEVELS.every((_,i) => themes.asset(i)?.naturalWidth > 0),
  prepare() {
    hideHintSoon();
    const stageBox=stage.getBoundingClientRect();
    const layout=document.createElement("div");
    document.body.append(layout);
    layout.innerHTML=`<style>
    #toast{visibility:hidden}
    #head,#promoFoot{z-index:1000;position:fixed;left:0;right:0;color:#fbf3db;
      background:#0e3a36;pointer-events:none;font-family:"Noto Sans CJK KR",sans-serif;
      font-weight:700;box-sizing:border-box;display:flex;align-items:center;justify-content:center;flex-direction:column}
    #head{top:0;height:${Math.floor(stageBox.top)-6}px;gap:8px;
      background:radial-gradient(ellipse at 50% 140%,#246454,#0e3a36 75%)}
    #promoFoot{bottom:0;top:${Math.ceil(stageBox.bottom)+8}px;letter-spacing:-.8px;font-size:18px}
    #legal{letter-spacing:-.2px;color:#d8eddb;font-size:12px;}
    #subtitle{font-size:18px;letter-spacing:-.6px}
    #hook{font-size:37px;color:#ffd270;letter-spacing:-2.1px;line-height:1.09;
       text-shadow:0 2px #204034;white-space:nowrap}
    #rail{width:73%;display:flex;gap:4px;height:3px;margin-top:8px}
    #rail b{flex:auto;border-radius:4px;background:#ffffff38}
    #rail .chosen{background:#ffd270}
    #head.win{height:76px;background:transparent}
    #head.win #hook,#head.win #subtitle,#head.win #rail{display:none}
    #promoFoot.win{background:transparent;top:auto;height:86px;justify-content:flex-start}
    #promoFoot.win b{font-size:24px;color:#ffd270;letter-spacing:-1.5px}
    #promoFoot small{font-size:12px;font-weight:500;letter-spacing:-.2px;color:#c0e4d4}
    </style>
    <div id="head"><div id="legal">게임 속 가상 자산 · 연출된 시연</div>
      <div id="subtitle"></div><div id="hook"></div>
      <div id="rail"><b></b><b></b><b></b></div></div>
    <div id="promoFoot"><b>100억 건물주 만들기</b></div>`;
    this.head=layout.querySelector("#head");
    this.foot=layout.querySelector("#promoFoot");
    this.history=[];
    this.pose(0);
  },
  pose(i) {
    if (i) startOver();
    this.shot=i;
    const put=(l,x)=>{const b=world.make(l,x,H-3-LEVELS[l].r,0,0); b.scale=1;};
    if(i===2){ put(8,W/2-65); put(7,W/2+67); }
    else put(4+i,W/2);
    S.current=[4,5,7][i];
    S.queue=[2,3,2];S.next=S.queue[0];drawNextChip();
    S.run.usedStock=true; // keep staged run out of mock leaderboard
    S.aim=.5; S.aiming=true;
    S.asset=recomputeAsset();
    ranks.reset(S.asset);timeAtk.checkAsset(S.asset);updateHUD();
    this.head.querySelectorAll('#rail b').forEach((b,n)=>b.classList.toggle("chosen",n===i));
    this.title(...[["금괴 두 개로","집을 산다고?"],["이번엔 원룸 두 채","합치면 뭐가 될까?"],["아파트 하나 남았다","왼쪽? 오른쪽?"]][i]);
  },
  title(s,h) {
    this.head.querySelector("#subtitle").textContent=s;
    const hook=this.head.querySelector("#hook");
    hook.textContent=h;
    hook.animate([{transform:"scale(.91)"},{transform:"scale(1.045)"},{transform:"scale(1)"}],{duration:240});
  },
  start(){
    sfx.unlock();
    const ac=sfx.ctx, proc=ac.createScriptProcessor(2048,1,1);
    const buffers=this.buffers=[];
    this.rate=ac.sampleRate;
    proc.onaudioprocess=e=>buffers.push(e.inputBuffer.getChannelData(0).slice());
    // Tee the actual game mix after the limiter. No external file or microphone.
    window.mixTap.connect(proc);proc.connect(ac.destination);
    this.t0=performance.timeOrigin+performance.now();
    let next=0, merged=0;
    const timeline=[
      [680,()=>{S.aiming=false;dropAt(.5);}],
      [2290,()=>this.pose(1)],
      [3190,()=>{S.aiming=false;dropAt(.5);}],
      [4900,()=>this.pose(2)],
      [7420,()=>{S.aiming=false;dropAt((W/2+67)/W);}],
    ];
    const step=()=>{
      const t=performance.timeOrigin+performance.now()-this.t0;
      while(next<timeline.length && t>=timeline[next][0]){timeline[next++][1](); merged=0;}
      if(t>=4900&&t<7420){
        S.aim=.5-.2*Math.sin(Math.min(1,(t-4900)/2250)*Math.PI*1.5);
      }
      if(S.merges>merged){
        merged=S.merges;
        this.history.push([Math.round(t),this.shot,S.merges,S.bodies.map(b=>b.level)]);
        if(this.shot===0)this.title("금괴 + 금괴","원룸 한 채!");
        if(this.shot===1)this.title("원룸 + 원룸","오피스텔!");
      }
      if(S.won){
        if(!this.wonAt) {
          this.wonAt=t;
          this.head.classList.add("win");
          this.foot.classList.add("win");
          this.foot.innerHTML="<b>100억 건물주 만들기</b><small>오른쪽 한 수로 2연쇄!</small>";
        }
        if(t>this.wonAt+1940){
          this.done=true;this.end=t;
          proc.disconnect();return;
        }
      }
      if(t<12000)requestAnimationFrame(step);
      else this.done=true;
    };
    requestAnimationFrame(step);
  },
  finish(){
    const pcm=new Int16Array(this.buffers.length*2048);
    this.buffers.forEach((chunk,n)=>chunk.forEach((v,j)=>pcm[n*2048+j]=Math.round(v*32767)));
    let raw="";const bytes=new Uint8Array(pcm.buffer);
    for(let n=0;n<bytes.length;n+=32768) raw+=String.fromCharCode(...bytes.subarray(n,n+32768));
    return {pcm:btoa(raw),rate:this.rate,t0:this.t0,end:this.end,history:this.history,
      won:S.won,animation:document.getElementById('victoryCount').textContent,errors:window.__GAME_ERRORS__};
  }
};
