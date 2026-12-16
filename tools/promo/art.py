"""Create offline marketing layouts from the local theme and the recorded demo."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64, subprocess, sys

HERE=Path(__file__).resolve().parent
ASSETS=HERE.parents[1]/"themes/paper-craft/assets"
OUT=Path(sys.argv[2]).resolve()
VIDEO=OUT/"BuildingMerge-Demo.mp4"

def data(raw):
    return "data:image/png;base64,"+base64.b64encode(raw).decode()

def chip(level,x,y,size,angle=0):
    assert size<=384
    url=data(next(ASSETS.glob(f"lv{level}-*.png")).read_bytes())
    return f'<img src="{url}" style="width:{size}px;left:{x}px;top:{y}px;transform:rotate({angle}deg)">'

def frame(t,crop):
    return data(subprocess.check_output(["ffmpeg","-v","error","-ss",str(t),"-i",str(VIDEO),
        "-vf",crop,"-frames:v","1","-c:v","png","-f","image2pipe","-"]))

STYLE="""<meta charset="utf-8"><html lang="ko"><style>
*{box-sizing:border-box;margin:0}body{background:#0b3735;color:#fff3d4;overflow:hidden;
  font-family:"Noto Sans CJK KR",sans-serif;font-weight:700;}
#poster{position:absolute;inset:0;background:radial-gradient(ellipse at var(--sun, 70% 65%),#e9be6d 0%,#328073 30%,#104c46 52%,#072e2e 100%)}
#poster:before{content:"";position:absolute;inset:0;
 background:repeating-conic-gradient(from -6deg at var(--sun,70% 65%),#fff8bc10 0 6deg,transparent 6deg 12deg)}
#poster:after{content:"";position:absolute;inset:28px;border:2px solid #ffeaac4a;border-radius:18px}
img{position:absolute;filter:drop-shadow(0 16px 10px #0b272d66)}
svg{position:absolute;inset:0;overflow:visible}
#city{position:absolute;bottom:-2px;left:0;width:100%;height:29%}
#city i{position:absolute;display:block;bottom:0;clip-path:polygon(0 8%,14% 8%,14% 4%,40% 4%,40% 0,80% 0,80% 8%,100% 8%,100% 100%,0 100%)}
#city i:before{content:"";display:block;position:absolute;inset:13% 12% 0;
  background:radial-gradient(#fff3b94d 18%,transparent 21%) 0 0/16px 24px}
#city i:after{content:"";display:block;position:absolute;inset:0 0 0 65%;background:#06232859}
section,header,footer,aside,h1,h2,p{position:absolute}
section,h1{letter-spacing:-.073em;line-height:1.1;text-shadow:0 .05em #122e31,0 .08em .2em #0a272a33}
header{letter-spacing:.055em}h2,p,footer{letter-spacing:-.045em}
em{color:#ffd064;font-style:normal}u{text-decoration:none}
#still img{filter:none}
</style>"""

def city(count):
    out='<div id="city">'
    for row in range(2):
        for i in range(count+1):
            width=100/count
            x=(i-.3*row)*width
            height=32+(i*73+row*5)%69
            color=["#16473fcc","#0c3334"][row]
            out+=f'<i style="width:{width+.15}%;height:{height*(1-row*.32)}%;left:{x}%;background:{color}"></i>'
    return out+'</div>'

def stars(points):
    return '<svg>'+''.join(f'<path fill="#fff6bb" transform="translate({x} {y}) scale({s})" d="M0 -1 Q.06 -.095 .75 0Q.06 .09 0 1 Q-.06 .09 -.75 0Q-.06 -.095 0 -1"/>' for x,y,s in points)+'</svg>'

def art(browser,w,h,name,content):
    page=browser.new_page(viewport={"width":w,"height":h},locale="ko-KR")
    page.set_content(STYLE+content)
    page.evaluate("document.fonts.ready")
    assert page.evaluate("Array.from(document.images).every(i=>i.complete&&i.naturalWidth)")
    assert page.evaluate("Array.from(document.querySelectorAll('section,h1,h2,header,p,footer')).every(e=>{let b=e.getBoundingClientRect(); return b.left>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight && b.top>=0})")
    page.screenshot(path=OUT/name)
    page.close()

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=sys.argv[1],headless=True)
    art(browser,1932,828,"Toss-Thumbnail.png",f"""
    <div id="poster" style="--sun:78% 51%">{city(26)}
    <section style="top:106px;left:128px;font-size:230px;line-height:1.24">
      <em>100억</em><br><u style="font-size:141px">건물주 만들기</u></section>
    <svg width="1932" height="828" fill="none" stroke="#ffedb5" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
    <path d="M1209 373v77M1171 412h76M1307 412h110l-40 40M1417 412l-40 -40"/></svg>
    {chip(8,1033,40,326,-9)}{chip(8,1033,460,326,7)}{chip(9,1440,220,384)}
    {stars([(1475,233,40),(1770,155,24),(1800,595,53),(985,407,23),(828,159,30),(97,664,28)])}
    </div>""")
    art(browser,1080,1920,"Shorts-Cover.png",f"""
    <div id="poster" style="--sun:50% 59%">{city(14)}
    <header style="top:188px;width:100%;font-size:40px;text-align:center">100억 건물주 만들기</header>
    <h1 style="font-size:147px;top:290px;text-align:center;width:100%;line-height:1.18">마지막 한 수<br><em>어디에 놓지?</em></h1>
    <svg width="1080" height="1920" fill="none" stroke="#ffe9af" stroke-width="10" stroke-dasharray="15 24" stroke-linecap="round">
    <path d="M421 982Q300 1054 300 1152M659 982Q780 1054 780 1152"/></svg>
    {chip(7,356,640,368)}{chip(8,110,1162,384,-7)}{chip(7,586,1162,384,5)}
    {stars([(239,798,43),(826,743,24),(832,935,38),(170,1164,17),(920,1155,43)])}
    <footer style="top:1618px;width:100%;text-align:center;font-size:36px">게임 속 가상 자산 · 연출된 시연</footer></div>""")
    stills=[
      (.889,"같은 블록을","포개 보세요","금괴 두 개를 합치면 원룸 한 채!"),
      (6.51,"한 번 놓고","두 번 합체!","아파트를 어느 쪽에 놓을까요?"),
      (9.48,"타워 두 채가","만나면?","강남에 내 빌딩 한 채!")]
    for number,(t,kicker,title,caption) in enumerate(stills,1):
        image=frame(t,"crop=720:892:0:157,scale=494:-2" if number==3 else "crop=720:764:0:356,scale=580:-2")
        art(browser,636,1048,f"Toss-Screen-{number}.png",f"""
        <div id="still" style="position:absolute;inset:0;text-align:center;background:radial-gradient(ellipse at 50% 50%,#28705f,#0b3433)">
        <p style="top:21px;width:100%;font-size:23px;letter-spacing:.04em;color:#bbe1cc">게임 속 가상 자산 · 연출된 시연</p>
        <h1 style="top:82px;width:100%;font-size:60px;line-height:1.13">{kicker}<br><em>{title}</em></h1>
        <img src="{image}" style="left:50%;top:558px;border-radius:24px;transform:translate(-50%,-50%)">
        <h2 style="bottom:83px;font-size:32px;width:100%">{caption}</h2>
        <footer style="bottom:28px;font-size:24px;color:#bbd8cd;width:100%">100억 건물주 만들기</footer></div>""")
    browser.close()
