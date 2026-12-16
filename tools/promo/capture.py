"""Offline real-game portrait capture. Python Playwright, FFmpeg, Noto Sans CJK KR."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import base64, json, mimetypes, subprocess, sys, tempfile

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
OUT=Path(sys.argv[2]).resolve()
OUT.mkdir(exist_ok=True,parents=True)

def serve(req):
    url=urlsplit(req.request.url)
    file=(ROOT/(url.path.lstrip("/") or "index.html")).resolve()
    if url.hostname!="studio.test" or ROOT not in file.parents or not file.is_file():
        req.abort()
        return
    body=file.read_bytes()
    if file==ROOT/"src/main.js":
        body+=b"\n"+(HERE/"studio.js").read_bytes()
    req.fulfill(body=body,content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream")

def capture(browser):
    page=browser.new_page(viewport={"width":360,"height":640},device_scale_factor=2,locale="ko-KR")
    page.route("**/*",serve)
    page.add_init_script("""const connect=AudioNode.prototype.connect;
      AudioNode.prototype.connect=function(dest,...rest){
        if(dest instanceof AudioDestinationNode && !window.mixTap) window.mixTap=this;
        return connect.call(this,dest,...rest);
      };""")
    page.goto("http://studio.test/?ab=60")
    page.wait_for_function("window.studio && studio.ready()")
    page.evaluate("studio.prepare()")
    page.wait_for_timeout(1100)
    cdp=page.context.new_cdp_session(page)
    frames=[]
    def save(event):
        frames.append((event["metadata"]["timestamp"]*1000,event["data"]))
        cdp.send("Page.screencastFrameAck",{"sessionId":event["sessionId"]})
    cdp.on("Page.screencastFrame", save)
    cdp.send("Page.startScreencast",{"format":"jpeg","quality":94,"everyNthFrame":1})
    page.evaluate("studio.start()")
    page.wait_for_function("studio.done",timeout=16000)
    cdp.send("Page.stopScreencast")
    data=page.evaluate("studio.finish()")
    pcm=base64.b64decode(data.pop("pcm"))
    print(data,"audio bytes",len(pcm),"captures",len(frames),flush=True)
    assert data["won"] and data["animation"]=="100" and not data["errors"]
    assert data["history"][-1][2:]==[2,[9]] and any(pcm)
    assert len(frames)>100 and len(pcm)>data["rate"]*data["end"]*.0019
    page.close()
    with tempfile.TemporaryDirectory() as temp:
        tmp=Path(temp)
        (tmp/"sound.raw").write_bytes(pcm)
        # Sample by presentation timestamp, never play missed frames faster.
        count=round(data["end"]*.03)
        cursor=0
        with (tmp/"take.mjpg").open("wb") as stream:
            for i in range(count):
                when=data["t0"]+i*1000/30
                while cursor+1<len(frames) and frames[cursor+1][0]<=when: cursor+=1
                stream.write(base64.b64decode(frames[cursor][1]))
        subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-f","mjpeg","-r","30",
          "-i",str(tmp/"take.mjpg"),"-f","s16le","-ar",str(data["rate"]),"-ac","1","-i",str(tmp/"sound.raw"),
          "-vf","scale=720:1280:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p",
          "-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709",
          "-c:v","libx264","-threads","3","-preset","fast","-crf","16","-c:a","aac","-b:a","128k",
          "-af","apad","-t",str(count/30),"-movflags","+faststart",str(OUT/"BuildingMerge-Demo.mp4")],check=True)
        data.update(frames=count,seconds=count/30,captures=len(frames),chrome=browser.version)
        (OUT/"capture.json").write_text(json.dumps(data,indent=2))

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=sys.argv[1],headless=True,
       args=["--autoplay-policy=no-user-gesture-required"])
    capture(browser)
    browser.close()
