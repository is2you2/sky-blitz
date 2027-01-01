import type { ParentCapabilities } from './ember-sdk';

export const sensorContextHint = '자세 조종은 휴대폰의 Ember 부모 페이지가 HTTPS 또는 localhost 환경이어야 합니다. 허용되어 열린 HTTP 게임 페이지도 Ember 센서 API를 사용할 수 있습니다. PC의 localhost 주소는 휴대폰에서는 사용할 수 없습니다.';

export function sensorAvailability(capabilities?: ParentCapabilities): string | undefined {
	if (capabilities && (!capabilities.parentSecureContext || !capabilities.sensors.orientation)) return '휴대폰의 Ember에서 자세 센서를 사용할 수 없습니다. HTTPS 접속 및 기기 지원을 확인하세요.';
}
