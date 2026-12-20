# Sky Blitz favicon

내장 `image_gen`으로 생성한 전투기 픽셀 아트 아이콘이다. 원본은 `works/sky-blitz-favicon-source.png`에 보관한다. 배포용 크기는 브라우저 Canvas의 최근접 보간으로 변환했으며 생성 이미지의 구도·색상은 변경하지 않았다.

- `static/favicon.ico`: 16×16, 32×32, 48×48 PNG 프레임
- `static/favicon-16.png`, `static/favicon-32.png`: 브라우저 탭
- `static/apple-touch-icon.png`: 180×180 홈 화면 아이콘
- `static/ui/sky-blitz-icon.png`: 256×256 재사용 이미지

공통 레이아웃에서 `$app/paths`의 asset 경로로 참조해 호스트·참가자·컨트롤러 모드에 적용한다. 기존 Svelte 기본 favicon은 제거했다.

## 생성 프롬프트

Create a single square favicon image for 'Sky Blitz', a retro low-poly pixel-art cooperative aerial combat game. Crisp 16-bit pixel sprite icon designed to remain recognizable at 16x16 and 32x32 pixels: one bold ivory and pale-gold fighter jet seen exactly from above, pointing straight up, symmetrical wide swept wings and a small dark teal cockpit. The plane should fill about 80 percent of the square with a generous simple silhouette. Solid very dark navy-teal background (#10232c), tiny restrained mint accent (#a7faed), flat colors, hard blocky pixel edges, minimal detail, no gradients, no shadows, no outlines finer than a logical pixel, no lettering, no words, no logos, no watermark, no scenery, no border, no mockup. Flat front-on square icon only. A visually clean pixel-art game favicon, not a detailed painting.
