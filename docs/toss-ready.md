# P2-17 · 앱인토스 연동 전 모의 검증

**2026-12-16 기준, 출시용이 아님.** `src/toss.js`는 순수 ES 모듈이며 SDK·브리지·네트워크·광고 단위·주문·실제 이용자 키에 접근하지 않는다. `ECONOMY.mock = true`를 유지한다. 모의 결과는 토스 실기기·심사·실제 수익화의 증거가 아니다.

저장소의 [조건 정리 §4](apps-in-toss-conditions.md)와 [인수 문서 §4-4](../AI_HANDOFF.md)를 검토했다. 아래에서 **모의 검증**과 **출시 전 남은 작업**을 구분한다.

| 항목 | 모의 검증 범위 | 출시 전 남은 작업 |
|---|---|---|
| 뒤로가기·종료 | `back()`은 확인 요청 한 번만 전달. `cancelExit()`은 취소, `confirmExit()`은 요청이 있어야 종료 콜백을 한 번 호출. 창을 직접 닫지 않음 | 열린 화면을 먼저 닫고 루트에서 확인. 안드로이드 시스템 백버튼·토스 닫기·취소 후 판/타이머 보존을 실기기에서 검증 |
| 전체 화면 | `setFullscreen(boolean)`과 `fullscreen`은 상태값뿐 | 실제 인게임 전체화면·세로 배치·안전 영역·백그라운드 음소거·재진입 및 입력 지연 점검 |
| 등급 | `getGradeLabel()`은 **등급분류 확인 전 · 모의 버전**으로 고정. 이용등급을 임의로 가정하지 않음 | 유효한 등급 증빙과 해당 게임의 동일성 확인 후 콘솔 등록 및 접속 화면 표시 확인 |
| 사용자별 저장 | `selectMockUser("mock:alice")`가 반환한 메모리 저장소에만 상태 보관. 범위 전환 시 이전 핸들 차단, 같은 가명 재선택 시 이 인스턴스 안에서만 복원. 유효하지 않은 가명은 차단 | 게임 전용 식별키 발급/오류 처리·영속화·복원·기존 저장값 이관과 기기 전환 검증. 브라우저의 기존 저장 키를 임의 변경하거나 다른 이용자에게 자동 이관하지 않음 |
| 미결 주문 | 모의 주문에 대해서만 지급·완료 통지를 구분하여 **횟수**로 반환. 실제 게임 아이템·결제 상태 변경 없음 | 서버에서 소유자·주문·SKU·결제 상태 검증 및 영속적 원자 처리, 취소·환불 대사, 완료 통지·실패 복구와 실기기 검증 |

## 광고 실패 규칙

- `adError(error)`는 항상 `rewarded: false`. 호출부는 대기 상태를 해제하고 **보상·판당 횟수 차감 없이** 다음 행동을 허용한다. 광고 취소, 실패, 단순 닫기와 보상 완료를 구별한다.
- **1005**: `hide: true`, 해당 모의 세션에서 광고 버튼 숨김. 지연된 실패 응답이 다시 열지 못한다. **1003**: 일시적 재고 부족으로 처리하며 시간 간격을 둔 다음 기회만 허용한다.
- 구형 Android의 **NO_AD**는 두 원인을 구별할 수 없어 광고 없이 진행한다. `failedToShow`·네트워크 오류도 진행을 막지 않는다. `retryLater`는 상태 표시일 뿐 자동 재요청은 없다.
- 2026-12-26 적용 공지 기준 전면형/보상형 코드 구분은 WebView SDK 3.0.0 이상 및 토스 앱 5.287.0 이상. 배너의 1005는 별도 기준(3.0.5 이상)이며 배너를 구현한 것은 아니다.

## 주문 재현 절차

`createTossMock({mockSkus: [...]})`에서 허용 목록을 주입한 뒤, 선택된 가명의 저장소에서 `scope.recoverPending({orders:[{orderId, sku, paymentCompletedDate}]})`를 호출한다. 실제 SDK의 키나 주문을 주입하지 않는다. 비동기 결과는 요청 시 받은 **scope**로 처리해야 계정 전환 후 늦게 온 응답을 거부할 수 있다.

- 기본 허용 SKU는 없음. 누락·형식 오류·미등록 SKU·다른 소유자/상품의 같은 주문을 거부한다. 추가 모의 상태가 있으면 PAID만 허용한다.
- `{grantOk:false}`는 지급 전 실패, `{completeOk:false}`는 지급 기록 후 완료 통지만 실패한 상황이다. 후자는 재시도 때 완료만 처리하며 반복 주문으로 중복 지급하지 않는다.
- 모의 원장은 휘발성이다. 프로세스 재시작·다중 기기·동시 주문 간 정합성을 보증하지 않는다. 실환경에서는 지급 기록을 먼저 확정한 뒤에만 `IAP.completeProductGrant({params:{orderId}})`를 호출해야 한다.
- 식별 가명과 주문 ID는 콘솔·계측·반환 통계에 전송하지 않는다. 테스트: `node test/toss.mjs` 및 `python3 test/headless_test.py`.

## 대조한 공식 문서

- [게임 출시 가이드](https://developers-apps-in-toss.toss.im/checklist/app-game), [사용자 식별키](https://developers-apps-in-toss.toss.im/guide/authentication/anon-key), [등급분류 FAQ](https://developers-apps-in-toss.toss.im/guide/faq)
- [광고 오류 대응 공지](https://techchat-apps-in-toss.toss.im/t/topic/5355)
- [IAP.getPendingOrders](https://developers-apps-in-toss.toss.im/documentation/sdk/domains-api/iap/iap.getpendingorders), [IAP.completeProductGrant](https://developers-apps-in-toss.toss.im/documentation/sdk/domains-api/iap/iap.completeproductgrant)
