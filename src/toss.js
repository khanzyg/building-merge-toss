/* P2-17 · 앱인토스 경계 모의 구현. 브리지, 광고, 결제, 실제 창 종료 없음.
   사용자/미결 주문은 한 인스턴스의 메모리에만 보관한다. 실 SDK가 아니다. */
export function createTossMock({ onExitRequest, onClose, mockSkus = [] } = {}) {
  let confirming = false, fullscreen = false, restricted = false;
  const users = new Map(), ledger = new Map(), skus = new Set(mockSkus);
  let active = null;

  // 테스트용 가명만 허용한다. 실제 식별자를 반환하거나 저장 키로 조합하지 않는다.
  // 사용자 전환 시 이전 핸들은 즉시 무효화해 늦게 끝난 작업이 다른 계정에 쓰지 못한다.
  function selectMockUser(alias) {
    active = null;
    if (typeof alias !== "string" || !/^mock:[a-zA-Z0-9_-]{1,48}$/.test(alias)) return null;
    if (!users.has(alias)) users.set(alias, new Map());
    const data = users.get(alias);
    const scope = { data };
    active = scope;
    return Object.freeze({
      getItem(key) {
        return active === scope && data.has(key) ? data.get(key) : null;
      },
      setItem(key, value) {
        if (active === scope) data.set(key, String(value));
      },
      removeItem(key) {
        if (active === scope) data.delete(key);
      },
      recoverPending(result, options) {
        return recover(scope, result, options);
      },
    });
  }

  // getPendingOrders() 모양의 픽스처. 지급과 완료 통지를 구분해 통지만 실패하면
  // 재진입 때 지급 없이 완료 통지만 재시도한다. 반환값은 횟수뿐이며 재고는 건드리지 않는다.
  function recover(scope, result, { grantOk = true, completeOk = true } = {}) {
    const out = { granted: 0, completed: 0, duplicate: 0, deferred: 0, rejected: 0 };
    if (!scope || active !== scope || !Array.isArray(result?.orders)) {
      return { ...out, blocked: true };
    }
    const seen = new Map();
    for (const order of result.orders) {
      const { orderId, sku, paymentCompletedDate } = order || {};
      if (typeof orderId !== "string" || !orderId.trim() || orderId !== orderId.trim()
          || typeof sku !== "string" || !sku.trim() || !skus.has(sku)
          || typeof paymentCompletedDate !== "string" || !Number.isFinite(Date.parse(paymentCompletedDate))
          || (order.status !== undefined && order.status !== "PAID")) {
        out.rejected++;
        continue;
      }
      let entry = ledger.get(orderId);
      if ((entry && (entry.owner !== scope.data || entry.sku !== sku))
          || (seen.has(orderId) && seen.get(orderId) !== sku)) {
        out.rejected++;
        continue;
      }
      if (seen.has(orderId) || entry?.completed) {
        out.duplicate++;
        continue;
      }
      seen.set(orderId, sku);
      if (!entry) {
        if (grantOk !== true) { out.deferred++; continue; }
        entry = { owner: scope.data, sku, completed: false };
        ledger.set(orderId, entry);
        out.granted++;
      }
      if (completeOk !== true) { out.deferred++; continue; }
      entry.completed = true;
      out.completed++;
    }
    return out;
  }

  function adError(error) {
    const codes = [error, error?.code, error?.message, error?.error?.code, error?.error?.message,
      error?.payload?.error?.code, error?.payload?.error?.message, error?.reason];
    if (codes.includes(1005) || codes.includes("1005")) restricted = true;
    // 1005를 확인하면 같은 세션의 지연 콜백으로 버튼이 다시 살아나지 않는다.
    const reason = restricted ? "restricted"
      : codes.includes(1003) || codes.includes("1003") ? "transient"
      : codes.includes("NO_AD") ? "unavailable" : "error";
    return { reason, hide: restricted, retryLater: !restricted, rewarded: false };
  }

  return Object.freeze({
    back() {
      if (confirming) return false;
      confirming = true;
      if (onExitRequest) onExitRequest();
      return true;
    },
    cancelExit() { confirming = false; },
    confirmExit() {
      if (!confirming) return false;
      confirming = false;
      if (onClose) onClose();
      return true;
    },
    get fullscreen() { return fullscreen; },
    setFullscreen(value) { fullscreen = value === true; },
    getGradeLabel() { return "등급분류 확인 전 · 모의 버전"; },
    adAvailable() { return !restricted; },
    adError,
    selectMockUser,
    recoverPending(result, options) { return recover(active, result, options); },
  });
}
