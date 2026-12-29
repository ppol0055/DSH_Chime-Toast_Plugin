# DSH 작업 완료 차임 & 토스트 플러그인

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 데스크톱/웹 GUI를 위한 브라우저 측 차임 + 선택적 OS 토스트 알림입니다.

- 다음 상황에서 짧은 합성 차임 소리(Web Audio, DSH에서 제공하는 에셋 없음)를 재생합니다:
  - 세션의 턴이 끝날 때,
  - 백그라운드 작업이 완료될 때,
  - 승인이나 질문이 대기 중일 때.
- 선택 사항으로, 동일한 이벤트에 대해 OS 알림도 띄울 수 있습니다.
- 설정 카드는 **Plugins page → Completion Chime** (볼륨, 이벤트별 켜고 끄기, 토스트 권한 프로브).

## 설치

DSH 플러그인 매니저를 통해서 이 저장소의 주소를 입력해 설치합니다:

```
github:ppol0055/DSH_Chime-Toast_Plugin
```

설치 후, GUI 페이지를 새로고침하거나, DSH 데스크톱 앱을 재실행해주세요.

## 노트

- `package.json` 에서 `dsh.client.inject`는 브라우저 **module ids**를 선언하고, `client.js`의 모듈 레벨 `inject`는 해당 모듈이 `ctx`에서 읽을 수 있는 **service names**를 선언합니다. 점으로 구분된 서비스 접근 (예: `ctx.uiSession.sessionStatus`)도 핵심 `@deepseek-ai/dsh-client-ui-conversation` 사례를 따라서 모듈 레벨 `inject` 목록에 있는 그대로의 점 표기 이름을 포함해서 선언해야 합니다. 이걸 빠뜨리는 경우, `cannot get property "uiSession.sessionStatus" without inject`라는 동기화 배너가 뜨니 주의가 필요합니다.
- Chromium은 첫 사용자 제스처가 있을 때까지 오디오 재생을 차단합니다. 처음으로 대기 중인 차임 소리는 다음 `pointerdown` 또는 `keydown`으로 미뤄집니다.
- 설정은 `ctx.configForms.get('completion-chime').set(...)`을 통해 프로필의 `cordis.patch.yml`에 저장됩니다.

전체 동작은 `docs/DETAIL.md`를 확인해 주시고, 클라이언트-API 스파이크 노트는 `docs/A1_SPIKE.md`를 확인해 주시기 바랍니다.

## 라이선스

MIT
