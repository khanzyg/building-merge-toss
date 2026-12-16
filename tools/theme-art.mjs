// Regenerate the two original 10-stamp sets. No external assets or runtime tools.
import { mkdirSync, writeFileSync } from "node:fs";
import { LEVELS, ECONOMY } from "../src/config.js";
const root=new URL("../themes/",import.meta.url);
const packs=[
  ["neon","네온 나이트","새벽 도심 · 전기빛 간판",0,1.12,"#181b54","#7cfbea","#ff7bcd","#ffe783"],
  ["snow","첫눈 마을","눈 덮인 지붕 · 따뜻한 창문",ECONOMY.themePack.price,.89,"#e8f6f4","#116364","#bf4132","#ffc641"],
];
const metadata = [{id:"paper-craft",name:"페이퍼 아트",description:"오리고 접은 종이 메달 블록 · 크라프트 보드",price:0,preview:"themes/paper-craft/assets/lv9-gangnam.png"}];
for (const [id,name,description,price,basePitch,bg,line,pop,gold] of packs) {
  const snow=id==="snow", face=snow?"#faf5e4":"#302977";
  const paper=snow?["#f8fffb","#deede9","#bfdbd5"]:["#eee9ff","#d3cefa","#afb0e7"];
  const stage=snow?["#a5d8d8","#92bbbe"]:["#303775","#191c51"];
  const palette={
    "bg-1":paper[0],"bg-2":paper[1],"bg-3":paper[2],
    "stage-1":stage[0],"stage-2":stage[1],
    ink:snow?"#16383e":"#252151","ink-2":snow?"#254c51":"#433c72",
    muted:snow?"#365452":"#504776",paper:paper[0],"paper-2":paper[1],
    kraft:snow?"#5a9388":"#8474ca","kraft-2":snow?"#376c62":"#554991",
    accent:snow?"#933730":"#653598","accent-2":pop,gold:"#a16b0a",danger:"#ac253a",ring:line,
  };
  const dir=new URL(id+"/",root);
  mkdirSync(new URL("assets/",dir),{recursive:true});
  const art=i=>{
    const fill=i%2?pop:line;
    const rect=(x,y,w,h,color,r=2)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+color+'"/>';
    const path=(d,color)=>'<path d="'+d+'" fill="'+color+'"/>';
    const star=(x,y,color)=>'<path transform="translate('+x+' '+y+')" fill="'+color+'" stroke="none" d="M0-8 2-2 8 0 2 2 0 8-2 2-8 0-2-2Z"/>';
    const text=(s,y,c)=>'<text x="64" y="'+y+'" text-anchor="middle" stroke="none" font-family="sans-serif" font-size="28" font-weight="900" fill="'+c+'">'+s+'</text>';
    let icon="";
    if (i<2) {
      icon='<circle cx="64" cy="66" r="41" fill="'+fill+'"/><circle cx="64" cy="62" r="35" fill="'+face+'"/>'+text(i?"500":"100",73,fill);
    } else if(i<4) {
      icon='<g transform="rotate(-14 64 64)">'+rect(21,42,86,52,fill,5)+rect(21,35,86,52,face,5)+
        path("M32 46h10M86 76h10","none")+text(i===2?"1만":"5만",72,fill)+'</g>';
    } else if(i===4) {
      for(const [x,y] of [[18,68],[61,68],[40,39]]) {
        icon+='<g transform="translate('+x+' '+y+')">'+path("M0 23 6 3H41L47 23Z",gold)+path("M6 3 14-5H48L41 3Z",face)+"</g>";
      }
    } else if(i===5) {
      icon=rect(35,53,58,49,face)+path("M23 60 64 23 105 60Z",pop)+rect(58,74,15,28,gold)+rect(40,70,9,12,line)+rect(80,70,9,12,line);
      if(snow)icon+=path("M21 56 64 18 107 56 99 58 64 29 28 60Z","#ffffff");
    } else {
      const tower=(x,y,w,paint,cols)=>{
        let out=rect(x,y,w,104-y,paint,3);
        for(let a=y+9;a<=95;a+=13)for(let col=0;col<cols;col++)
          out+='<g stroke="none">'+rect(x+6+col*(w-8)/cols,a,Math.min(7,(w-12)/cols-2),7,((a+col)%3)?gold:line,1)+'</g>';
        if(snow)out+=rect(x-2,y-2,w+4,7,"#ffffff",3);
        return out;
      };
      icon=i===6?tower(37,31,54,face,3):i===7?tower(24,43,38,face,2)+tower(60,25,43,face,2):
        i===8?path("M64 11V30M48 34H80","none")+tower(43,29,42,face,2)+rect(37,47,54,10,pop):
        tower(21,60,24,face,1)+tower(83,52,24,face,1)+tower(44,31,40,face,2)+path("M42 30 40 14 55 19 64 8 73 19 88 14 86 30Z",gold);
      icon+=path("M22 104H106","none");
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 128 128">'+
      '<circle cx="64" cy="64" r="62" fill="'+bg+'"/><circle cx="64" cy="64" r="56" fill="none" stroke="'+fill+'" stroke-width="2" stroke-dasharray="'+(snow?"3 4":"42 5")+'"/>'+
      '<g stroke="'+fill+'" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round">'+icon+'</g>'+
      star(31,31,pop)+star(99,38,gold)+star(92,100,line)+'</svg>\n';
  };
  const levels=LEVELS.map((level,i)=>{
    const asset="assets/lv"+i+".svg";
    writeFileSync(new URL(asset,dir),art(i));
    return {asset,label:level.short,emoji:level.emoji,assetScale:1};
  });
  const theme={id,name,description,price,currency:"KRW",palette,levels,sound:{basePitch},block:{assetScale:1,ring:line,label:false,shadow:"rgba(36,22,75,.28)"}};
  writeFileSync(new URL("theme.json",dir),JSON.stringify(theme,null,2)+"\n");
  metadata.push({id,name,description,price,preview:"themes/"+id+"/assets/lv9.svg"});
}
writeFileSync(new URL("index.json",root),JSON.stringify({version:2,themes:metadata},null,2)+"\n");

