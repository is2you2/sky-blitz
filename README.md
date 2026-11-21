# Sky Blitz

로컬 비행 훈련 프로토타입입니다. `npm install` 후 `npm run dev`를 실행하고 표시된 주소를 데스크톱 브라우저에서 엽니다. 화면 아래에 키보드·마우스와 표준 게임패드 조작이 표시됩니다.

`npm run build`는 GLB를 포함한 정적 사이트를 `build/`에 생성합니다. 로컬에서 배포 결과를 확인하려면 `npm run preview`를 실행합니다.

## Blender 모델 교체

임시 모델은 `static/models/`의 GLB 파일입니다. 파일명을 유지해 덮어쓰면 게임에서 교체 모델을 읽습니다.

| 파일 | 용도 | 원점 |
| --- | --- | --- |
| `player.glb`, `fighter.glb` | 플레이어·적 기체 | 동체 중심 |
| `cruiser.glb`, `aegis.glb`, `carrier.glb` | 순양함·이지스함·항공모함 | 수면과 선체 중앙의 교차점 |
| `gatling.glb`, `missile.glb` | 개틀링·미사일 타워 | 지면과 기단 중앙의 교차점 |

기준은 **내보낸 GLB**의 좌표입니다. 위쪽은 +Y, 기수·함수·포신 방향은 −Z, 오른쪽은 +X입니다. Blender의 glTF 2.0 내보내기에서 GLB를 선택하고 +Y Up을 사용합니다. 한 단위는 게임에서 1 m이며, 임시 플레이어 기체는 길이 약 8 m입니다. 렌더링 모델과 표적 판정 반경은 별도로 관리하므로 크기가 크게 바뀌면 `src/lib/flight/training.ts`의 판정 반경도 함께 조정합니다.
