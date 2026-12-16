import { strict as assert } from "node:assert";
import { createTossMock } from "../src/toss.js";
import { ECONOMY } from "../src/config.js";
import { AbTest, Telemetry } from "../src/analytics.js";

assert.equal(ECONOMY.mock, true);
const events = [];
const sku = ECONOMY.timePack.product;
const toss = createTossMock({
  onExitRequest: () => events.push("ask"), onClose: () => events.push("close"),
  mockSkus: [sku, ECONOMY.itemPack.product],
});
assert.equal(toss.confirmExit(), false);
assert.equal(toss.back(), true);
assert.equal(toss.back(), false);
toss.cancelExit();
assert.equal(toss.confirmExit(), false);
toss.back();
assert.equal(toss.confirmExit(), true);
assert.equal(toss.confirmExit(), false);
assert.deepEqual(events, ["ask", "ask", "close"]);
assert.equal(toss.fullscreen, false);
toss.setFullscreen(true);
assert.equal(toss.fullscreen, true);
toss.setFullscreen(false);
assert.equal(toss.fullscreen, false);
assert.equal(toss.getGradeLabel(), "등급분류 확인 전 · 모의 버전");

for (const [input, reason] of [
  [1003, "transient"], [{code: "1003"}, "transient"], [new Error("NO_AD"), "unavailable"],
  ["NO_AD", "unavailable"], [{type: "failedToShow"}, "error"], [null, "error"],
]) {
  assert.deepEqual(toss.adError(input), {reason, hide:false, retryLater:true, rewarded:false});
  assert.equal(toss.adAvailable(), true);
}
for (const input of [1005, {code:"1005"}, {payload:{error:{code:1005}}}, {error:{code:"1005"}}]) {
  const ads = createTossMock();
  const hidden = {reason:"restricted", hide:true, retryLater:false, rewarded:false};
  assert.deepEqual(ads.adError(input), hidden);
  assert.deepEqual(ads.adError(1003), hidden);
  assert.equal(ads.adAvailable(), false);
}

const paymentCompletedDate = "2026-12-16T00:00:00Z";
const first = { orderId:"mock-order-1", sku, paymentCompletedDate };
const batch = (...orders) => ({orders});
const one = batch(first);
assert.equal(toss.recoverPending(one).blocked, true);
assert.equal(toss.selectMockUser("invalid"), null);
const scope = toss.selectMockUser("mock:alice");
const assignment = new AbTest({storage:scope, rng:()=>0}).group;
scope.setItem("score", 42);
const telemetry = new Telemetry({storage:scope});
telemetry.record("game_start", {mode:"mock"});
telemetry.flush();
assert.equal(JSON.stringify([toss, scope, telemetry.events(), telemetry.summary()]).includes("mock:alice"), false);
assert.equal(scope.getItem(telemetry.key).includes("mock:alice"), false);
const counts = (changes) => ({granted:0, completed:0, duplicate:0, deferred:0, rejected:0, ...changes});
assert.deepEqual(scope.recoverPending({}), {...counts(), blocked:true});
assert.deepEqual(scope.recoverPending(batch(first, first), {grantOk:false}), counts({deferred:1, duplicate:1}));
assert.deepEqual(scope.recoverPending(batch(first, first), {completeOk:false}), counts({granted:1, deferred:1, duplicate:1}));
const bob = toss.selectMockUser("mock:bob");
assert.equal(scope.recoverPending(one).blocked, true);
assert.equal(scope.getItem("score"), null);
scope.setItem("score", 51);
assert.equal(bob.getItem("score"), null);
assert.deepEqual(bob.recoverPending(one), counts({rejected:1}));
const resumed = toss.selectMockUser("mock:alice");
assert.equal(new AbTest({storage:resumed, rng:()=>0.99}).group, assignment);
assert.equal(resumed.getItem("score"), "42");
assert.deepEqual(resumed.recoverPending(one), counts({completed:1}));
assert.deepEqual(toss.recoverPending(one), counts({duplicate:1}));
assert.deepEqual(resumed.recoverPending(batch(
  {...first, sku:ECONOMY.itemPack.product}, {...first, sku:"other"}, null,
  {...first, orderId:" "}, {...first, paymentCompletedDate:""}, {...first, status:"CANCELLED"},
  {...first, status:"FAILED"}, {...first, orderId:"mock-order-2"},
)), counts({granted:1, completed:1, rejected:7}));
assert.equal(JSON.stringify([toss, resumed]).includes(first.orderId), false);
assert.equal(toss.selectMockUser(null), null);
assert.equal(resumed.recoverPending(one).blocked, true);
assert.equal(toss.recoverPending(one).blocked, true);
console.log("Toss mock: exit/fullscreen, ad errors, user scope, pending recovery passed");
