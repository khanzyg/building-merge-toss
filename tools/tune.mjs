// Read-only CLI panel; temporary options affect the simulation only.
import { createInterface } from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DROP_TIERS, TIME_ATTACK } from "../src/config.js";
const panel = createInterface({input:process.stdin,output:process.stdout});
async function ask(label, fallback) {
  return (await panel.question(label + " [" + fallback + "] ")).trim() || String(fallback);
}
try {
  console.log("100억 · 드롭 튜너   [테스트 전용 / 저장하지 않음]");
  const pool = (await ask("원룸 이후 드롭 레벨(쉼표로 구분)", DROP_TIERS[0].pool)).split(",").map(Number);
  const seconds = Number(await ask("돌파 보너스(초)", TIME_ATTACK.bonuses[0].sec));
  const n = Number(await ask("군별 판 수", 5));
  const height = Number(await ask("세로 보드 높이", 540));
  if (!pool.length || pool.some(l=>!Number.isInteger(l)||l<0||l>5) ||
      !Number.isInteger(seconds) || seconds<0 || seconds>25 ||
      !Number.isInteger(n) || n<1 || n>100 ||
      !Number.isInteger(height) || height<320 || height>900) throw Error("입력 범위 확인: 레벨 0~5, 0~25초, 1~100판, 320~900px");
  const script = fileURLToPath(new URL("../test/balance.mjs", import.meta.url));
  process.exitCode=spawnSync(process.execPath,[script,String(n),String(height),JSON.stringify({pool,seconds})],{stdio:"inherit"}).status ?? 1;
} finally { panel.close(); }
