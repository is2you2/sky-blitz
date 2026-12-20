# Ember 로컬 렌더링 연동

Sky Blitz는 제공된 `open-local` / `join` API를 사용한다. 초대 링크는 Ember 반환값을 그대로 사용하며 참가자 iframe이 추가 방 WebSocket을 생성하지 않는다. 입력 설정·채팅은 Ember 컴포넌트를 사용한다. 모바일 조작기와 로컬 렌더링은 게임에서 구현한다.

## 센서 API

최신 SDK의 `sensors.start({orientation:true})` / `sensors.stop()`을 사용한다. 이벤트를 먼저 구독하고 수집을 요청하면 Ember 부모 페이지가 허용 버튼과 브라우저 권한 요청을 담당한다. 게임 iframe에는 직접 센서 권한이 없어도 된다. 게임은 `sensor-status`와 `sensor-orientation`을 받아 화면 방향·쿼터니언·중립 자세를 계산하고 기존 WebRTC 데이터 채널로 목표를 보낸다. iframe 센서 권한 위임 패치는 제거했다.

Ember가 Modules 이탈·문서 숨김·방 종료·프레임 교체에 맞춰 수집을 중지한다. 게임도 중지 이벤트와 오래된 샘플에 입력을 해제하고 재시작을 명시적으로 요청한다. 센서를 사용할 수 없을 때는 버튼·패드 입력을 사용할 수 있다. `sensors`를 제공하는 최신 Ember 빌드가 필요하다.

## 이전 초대 처리 문제

이전에 초기화 중 `participant` 주소가 누락되던 문제는 현재 Ember의 `parseRemoteInvitation` 경로에서 처리된다. 과거 수정 제안은 더 이상 현재 배포의 필수 단계가 아니다.

## 검증

Ember 원본은 수정하지 않는다. 최신 소스를 `/tmp/sky-ember-local-check`로 복사해 빌드하고 실제 컴포넌트·SDK·방 서버와 Sky Blitz 정적 빌드를 조합해 브라우저 검사에서 부모 권한 승인·거부, 교차 출처 센서 수신, 백그라운드 중지·재개, 버튼 전용 모드, 기존 페어링·양손 배치·4인 접속을 확인했다. 센서와 권한 응답은 테스트용 가상 값으로 주입했다. 실제 휴대폰의 축 방향·드리프트·iOS 권한 UI와 WAN 성능은 별도 확인 대상이다. 두 기기 절차는 [STATE_MULTIPLAYER.md](./STATE_MULTIPLAYER.md)를 참고한다.
