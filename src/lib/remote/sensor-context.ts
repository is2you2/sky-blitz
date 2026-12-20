export const sensorContextHint = '자세 조종은 휴대폰의 Ember와 게임 페이지 모두 HTTPS 또는 localhost에서 열어야 합니다. PC의 localhost 주소는 휴대폰에서는 사용할 수 없습니다.';

export function sensorAvailability(): string | undefined {
	// Ember owns collection and browser permission in the parent page.
	// Do not reject a module because its iframe lacks direct sensor permission.
	if (!window.isSecureContext) return sensorContextHint;
}
