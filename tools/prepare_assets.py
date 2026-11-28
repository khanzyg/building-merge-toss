#!/usr/bin/env python3
"""
테마 에셋 후처리 스크립트 — 종이 메달 PNG 를 게임용으로 다듬는다.

원본은 1024~1254px 정사각 PNG 로, 종이 메달이 **순백 배경** 위에 놓여 있다.
이 스크립트는
  1) 네 모서리에서 흰 배경을 flood fill 로 지워 알파(투명)로 만들고
  2) 메달 경계에 맞춰 잘라 정사각형으로 패딩한 뒤
  3) 384x384 로 리사이즈해 저장한다.

사용법:
    python3 tools/prepare_assets.py                 # 기본: ../downloads/pa-lv*.png → themes/paper-craft/assets/
    python3 tools/prepare_assets.py --src DIR --out DIR

새 테마를 만들 때도 같은 방식으로 쓰면 된다(흰 배경 + 원형 뱃지 원본 → 투명 PNG).
"""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = 384          # 게임에서 쓰는 최종 해상도
THRESH = 42         # 흰 배경 판정 허용 오차(클수록 그림자까지 먹는다)
FEATHER = 1.2       # 알파 가장자리 부드럽게(px)


def cutout(src: Path, size: int = SIZE, thresh: int = THRESH) -> Image.Image:
    im = Image.open(src).convert("RGB")
    # flood fill 로 바깥 배경만 지운다(메달 내부의 흰 종이는 그대로 남는다)
    work = im.copy()
    magic = (255, 0, 255)
    w, h = work.size
    for xy in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        try:
            ImageDraw.floodfill(work, xy, magic, thresh=thresh)
        except Exception:
            pass

    px = work.load()
    alpha = Image.new("L", (w, h), 255)
    ap = alpha.load()
    for y in range(h):
        for x in range(w):
            if px[x, y] == magic:
                ap[x, y] = 0

    # 살짝 부드럽게 → 계단현상/흰 테두리 제거
    alpha = alpha.filter(ImageFilter.GaussianBlur(FEATHER))

    out = im.convert("RGBA")
    out.putalpha(alpha)

    bbox = out.getbbox()
    if bbox:
        out = out.crop(bbox)

    # 정사각 패딩
    side = max(out.size)
    pad = int(side * 0.02)
    canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (0, 0, 0, 0))
    canvas.paste(out, ((canvas.width - out.width) // 2, (canvas.height - out.height) // 2), out)
    small = canvas.resize((size, size), Image.LANCZOS)
    # 384px 그대로는 1장 220KB → 모바일 로딩이 느리다. 256색으로 줄여 ~40KB.
    return small.quantize(colors=256, method=Image.FASTOCTREE)


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=str(root.parent / "downloads"))
    ap.add_argument("--out", default=str(root / "themes/paper-craft/assets"))
    ap.add_argument("--size", type=int, default=SIZE)
    args = ap.parse_args()

    src_dir = Path(args.src)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    sources = [
        ("lv0-coin100.png", "pa-lv0-test.png"),
        ("lv1-coin500.png", "pa-lv1.png"),
        ("lv2-bill10000.png", "pa-lv2.png"),
        ("lv3-bill50000.png", "pa-lv3.png"),
        ("lv4-gold.png", "pa-lv4.png"),
        ("lv5-room.png", "pa-lv5.png"),
        ("lv6-officetel.png", "pa-lv6.png"),
        ("lv7-apartment.png", "pa-lv7.png"),
        ("lv8-tower.png", "pa-lv8.png"),
        ("lv9-gangnam.png", "pa-lv9.png"),
    ]
    for dst_name, src_name in sources:
        src = src_dir / src_name
        if not src.exists():
            print(f"  ! missing {src}")
            continue
        img = cutout(src, args.size)
        dst = out_dir / dst_name
        img.save(dst, optimize=True)
        print(f"  {src_name} -> {dst.relative_to(root)}  {dst.stat().st_size // 1024}KB")


if __name__ == "__main__":
    main()
