// 승리 한 번에만 실행. 결과창 예약·취소는 기존 resultLater가 계속 담당한다.
// 카운터는 완성한 빌딩의 표시 금액일 뿐 실제 자산/점수에는 손대지 않는다.
let victoryFrame = 0;

export function resetVictory() {
  if (victoryFrame) window.cancelAnimationFrame(victoryFrame);
  victoryFrame = 0;
  const scene = document.getElementById("victoryScene");
  if (scene && scene.hidden === false) {
    scene.hidden = true;
    scene.classList.remove("is-moving", "is-complete");
    document.getElementById("victoryTower").textContent = "";
  }
}

export function playVictory(value, art) {
  const scene = document.getElementById("victoryScene");
  const counter = document.getElementById("victoryCount");
  const tower = document.getElementById("victoryTower");
  if (!scene || !tower || !counter || typeof scene.hidden !== "boolean") return 520;

  resetVictory();
  // 로드한 테마 그림을 재사용한다. 그림이 없어도 CSS 빌딩이 남는다.
  if (art && art.naturalWidth) tower.appendChild(art.cloneNode(false));
  const target = value / 100000000;
  const reduced = !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  scene.hidden = false;
  if (reduced) {
    counter.textContent = target;
    return 1100;
  }

  scene.classList.add("is-moving");
  counter.textContent = "0";
  const start = performance.now();
  function count(now) {
    const t = Math.min(1, Math.max(0, (now - start - 180) / 980));
    const shown = String(t === 1 ? target : Math.floor(target * (1 - (1 - t) ** 2)));
    if (shown !== counter.textContent) counter.textContent = shown;
    if (t < 1) victoryFrame = window.requestAnimationFrame(count);
    else {
      victoryFrame = 0;
      scene.classList.add("is-complete");
    }
  }
  victoryFrame = window.requestAnimationFrame(count);
  return 2100;
}
