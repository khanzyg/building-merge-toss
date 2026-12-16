"""Build only the WebView payload, not a signed .ait. No deployment."""
import json
import re
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
FILES = {}
ALLOWED = re.compile(
    r"index\.html|styles/[a-z0-9_-]+\.css|src/[a-z0-9_-]+\.js|themes/index\.json|"
    r"themes/[a-z0-9-]+/(theme\.json|assets/[a-z0-9_-]+\.(png|webp|svg))"
)


def include(name):
    if name in FILES:
        return FILES[name]
    path = ROOT / name
    if not ALLOWED.fullmatch(name) or path.resolve() != path:
        raise ValueError(f"Not in the game allowlist: {name}")
    data = path.read_bytes()
    if b"__MERGE_GAME__" in data:
        raise ValueError("Debug code in release payload")
    FILES[name] = data
    if name.endswith(".js"):
        for dep in re.findall(r'^import .*? from ["\']\./([\w-]+\.js)', data.decode(), re.M):
            include("src/" + dep)
    return data


def build(dest):
    html = include("index.html").decode()
    for dep in re.findall(r'(?:src|href)="((?:src|styles)/[^"?]+)', html):
        include(dep)
    for row in json.loads(include("themes/index.json"))["themes"]:
        include(row["preview"])
        base = "themes/" + row["id"] + "/"
        theme = json.loads(include(base + "theme.json"))
        for level in theme["levels"]:
            include(base + level["asset"])
    if "src/main.js" not in FILES or "styles/app.css" not in FILES:
        raise ValueError("Missing entry point")
    with ZipFile(dest, "x") as output:
        for name in sorted(FILES):
            print(name, len(FILES[name]))
            output.writestr(ZipInfo(name), FILES[name], compress_type=ZIP_DEFLATED)
    with ZipFile(dest) as output:
        assert sorted(FILES) == output.namelist() and output.testzip() is None
    print("WebView only:", len(FILES), "files,", sum(map(len, FILES.values())), "bytes raw,", dest.stat().st_size, "bytes compressed")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
