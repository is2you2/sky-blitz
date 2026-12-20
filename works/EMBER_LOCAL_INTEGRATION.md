# Ember 로컬 렌더링 연동

Sky Blitz는 제공된 `open-local` / `join` API를 사용한다. 초대 링크는 Ember 반환값을 그대로 사용하며 참가자 iframe이 추가 방 WebSocket을 생성하지 않는다. 입력 설정·채팅은 Ember 컴포넌트를 사용한다. 가상 조작기는 문서 요구에 따라 게임에서 구현한다.

## 현재 Ember의 초대 처리 문제

2026-12-20 확인한 `../pjcone` 소스에서 `remote-play.svelte.ts`의 최초 초대 해석은 `participant`를 `moduleUrl`로 보존한다. 그러나 이후 `global.svelte.ts`의 `handleQuickAct()`가 `remotePlay.target`을 `{server, roomId}`로 덮어써 해당 값을 제거한다.

그 결과 올바른 `open-local` 초대도 기존 영상 수신 화면으로 열린다. 게임에 연결하기 전에 발생하는 문제이므로 참가자 페이지 안에서 해결할 수 없다. Ember의 참가 요청은 게임의 `client: sky-state` 없이 도착해 거절된다.

수정 제안은 [EMBER_LOCAL_INVITATION.patch](./EMBER_LOCAL_INVITATION.patch)에 있다. Ember 원본에는 적용하지 않았다. 이 패치를 검토해 Ember 프로젝트에서 적용·재빌드해야 실제 초대 흐름이 동작한다. HTTP(S)·인증정보 없는 참가자 URL만 허용하고 일반 영상 초대의 기존 경로는 유지한다.

## 검증 환경

Ember 원본을 `/tmp/sky-ember-local-check`에 복사하고, 복사본에만 수정 제안을 적용해 빌드했다. 실제 Ember 컴포넌트·SDK·방 서버와 Sky Blitz 정적 빌드를 조합한 Chromium 검사에서 참가자 3명, 저장 매핑 변경, 설정 재열기, 무기 입력, 기체 전환, 양방향 Ember 채팅, Leave 후 재입장이 통과했다. 참가자당 방 소켓 1개, 호스트 화면 캡처 0회, 미디어 트랜시버 0개도 확인했다. 외부 Ember 프로젝트 파일은 변경하지 않는다.

두 기기 배포 절차는 [STATE_MULTIPLAYER.md](./STATE_MULTIPLAYER.md)의 마지막 절을 참고한다. 실제 분리된 기기·WAN 성능은 이 로컬 브라우저 검사와 별도로 확인해야 한다.
