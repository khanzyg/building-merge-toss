#!/usr/bin/env python3
"""deploy 버전 올리기 — 배포 직후에도 브라우저가 옛 파일을 쓰지 않게 한다.

GitHub Pages 는 정적 파일을 `cache-control: max-age=600` 으로 내려준다.
그래서 index.html 이 참조하는 app.css · main.js 와, 모듈끼리 import 하는
`?v=` 값을 한 번에 올린다. (빌드 도구 없이 캐시만 무효화하는 방법)

    python3 tools/bump_version.py        # 현재 값 +1
    python3 tools/bump_version.py 3      # 3 으로 고정
    python3 test/headless_test.py        # 테스트는 import 줄을 지우므로 영향 없음
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGETS = [ROOT / "index.html"] + sorted((ROOT / "src").glob("*.js"))
PATTERN = re.compile(r"(\?v=)([0-9]+)")


def current_version():
    for p in TARGETS:
        m = PATTERN.search(p.read_text(encoding="utf-8"))
        if m:
            return int(m.group(2))
    return 0


def main():
    if len(sys.argv) > 1:
        new = int(sys.argv[1])
    else:
        new = current_version() + 1
    changed = 0
    for p in TARGETS:
        src = p.read_text(encoding="utf-8")
        out, n = PATTERN.subn(lambda m: m.group(1) + str(new), src)
        if n:
            p.write_text(out, encoding="utf-8")
            changed += n
    print(f"🔖 캐시 무효화 버전 → v{new} ({changed}곳 갱신)")


if __name__ == "__main__":
    main()
