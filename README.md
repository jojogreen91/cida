# CIDA

**보면서 말로 편집하는 영상 작업 창.** 화면에는 영상과 타임라인만 있고, 편집은 연결된 AI에게 말로 시킵니다.

*A minimal video editing window for macOS. You watch the timeline; the AI you connect over MCP (Claude Code, Codex and others) does the editing. The interface is in Korean.*

![첫 화면](docs/home.png)

## 이런 식으로 씁니다

CIDA를 AI 대화창 옆에 띄워 두고 이렇게 말하면, 타임라인이 바로 바뀝니다.

> 숲길 영상을 3마디부터 넣고, 뒤에 있는 컷들은 순서를 바꿔 줘
>
> 지금 보고 있는 데에 "먼 곳으로"라고 제목 넣어 줘. 글씨는 바탕체로 크게
>
> 이 컷 1.5배로 빠르게 하고 소리는 꺼 줘
>
> 좋아, 렌더링해 줘

AI는 지금 보고 있는 위치와 고른 컷을 알 수 있어서 "여기", "이 컷"이라고 말해도 됩니다. 간단한 일은 마우스로 직접 해도 됩니다. 어느 쪽으로 고치든 되돌릴 수 있습니다.

![편집 화면](docs/edit.png)

## 할 수 있는 일

- **영상 트랙 여러 개**: 위 트랙이 아래를 가립니다. 콘티를 아래에 깔고 완성된 컷을 위에 하나씩 올리는 식으로 씁니다. 트랙마다 끄고 켤 수 있고, 끌어서 순서를 바꿉니다. 트랙이 많으면 타임라인만 크게 볼 수 있습니다.
- **시간, 프레임, 마디**: 눈금을 셋 중 하나로 바꿉니다. BPM과 박자를 넣으면(안 넣어도 됩니다) 컷이 박자에 붙습니다.
- **자막**: 무료 글꼴 70가지가 들어 있습니다. 스타일에 이름을 붙여 두면 한 번에 바꿀 수 있습니다.
- **빈 컷**: 아직 영상이 없는 장면은 제목만 적어 점선으로 자리를 잡아 둡니다.
- **프레임 단위 편집**: 위치는 전부 정수 프레임으로 저장합니다. 23.976부터 60까지 됩니다.
- **문서**: 영상에 대해 쓴 글과 참고 자료를 프로젝트 안에 같이 둡니다. AI가 쓰고 정리하고, 화면에서는 골라서 읽습니다.
- **렌더링**: 누르면 형식(H.264, H.265, ProRes 422 HQ)과 크기(HD부터 4K까지)를 고르고 시작합니다. 결과는 그 창에서 바로 재생해 봅니다. 다 만든 뒤 장면 수, 컷 위치, 색, 소리 싱크를 스스로 확인하고, 통과해야 완성본을 내놓습니다.

![마디 눈금](docs/timeline.png)

![렌더링 설정](docs/render.png)

| 렌더링하는 중 | 끝났을 때 |
| --- | --- |
| ![렌더링 진행](docs/rendering.png) | ![렌더링 결과](docs/done.png) |

## 필요한 것

- macOS (지금은 맥에서만 됩니다)
- [Node.js](https://nodejs.org) 22 이상
- [ffmpeg](https://ffmpeg.org) (ffprobe 포함)
- Google Chrome 또는 Chromium (렌더링할 때 자막을 그리는 데 씁니다)

Homebrew가 있으면 이렇게 설치합니다.

```bash
brew install node ffmpeg
```

## 시작하기

글꼴이 들어 있어서 내려받는 크기가 큽니다(풀면 약 260MB). 따로 설치할 패키지는 없습니다.

```bash
git clone --depth 1 https://github.com/jojogreen91/cida.git
```

```bash
cd cida && node server.mjs
```

브라우저에서 http://localhost:4777 을 엽니다. 다른 포트를 쓰려면 `PORT=5000 node server.mjs`처럼 켭니다.

## AI 연결하기

첫 화면의 로고 옆에 있는 반짝이를 누르고, 쓰는 AI의 **연결**을 누릅니다. 새로 여는 대화부터 쓸 수 있습니다. 연결되면 반짝이가 주황색으로 채워집니다.

<img src="docs/ai.png" width="500" alt="AI 연결 창">

터미널에서 해도 됩니다.

```bash
node setup.mjs claude
```

`claude` 자리에 `codex`나 `gemini`를 넣을 수 있습니다. MCP를 쓰는 다른 AI라면 **안내문 복사**를 눌러 그대로 붙여 넣으세요. 직접 적을 때는 다음 둘 중 하나입니다.

- 명령: `node /내려받은/위치/cida/mcp.mjs` (CIDA가 꺼져 있으면 알아서 켭니다)
- 주소: `http://localhost:4777/mcp`

> 실제 앱에 연결되는 것까지 확인한 AI는 Claude Code입니다. Codex와 Gemini CLI는 등록 기능은 있지만 실제 앱에서는 아직 확인하지 않았습니다.

## 단축키

| 키 | 하는 일 |
| --- | --- |
| Space | 재생, 멈춤 |
| ← → | 1초 이동 |
| Shift + ← → | 한 프레임 이동 |
| + − | 플레이헤드를 가운데에 두고 타임라인 확대, 축소 |
| Shift + Enter | 타임라인 전체 보기 |
| F | 미리보기 전체 화면 켜기, 끄기 |
| Delete | 고른 컷이나 트랙 빼기 |
| ⌘Z, ⇧⌘Z | 되돌리기, 다시 하기 |
| Option 누르고 끌기 | 자석처럼 붙지 않게 옮기기 |

## 프로젝트 폴더

프로젝트는 `~/cida-projects/` 아래에 하나씩 생깁니다. 폴더 하나에 다 들어 있어서 통째로 옮겨도 열립니다.

```
먼 곳으로/
  project.json   편집 내용
  sources/       영상, 이미지, 소리
  docs/          영상에 대한 글과 참고 자료
  renders/       완성본
  history/       고치기 전 편집 내용과 문서
```

모든 작업은 이 컴퓨터 안에서 합니다. CIDA가 영상을 다른 곳으로 보내지는 않습니다. 다만 연결한 AI가 소스를 들여다보면 그 장면은 그 AI 서비스로 전달됩니다.

## 만드는 사람을 위해

외부 패키지 없이 Node.js와 브라우저 기본 기능만 씁니다. 할 수 있는 일은 전부 [actions.mjs](actions.mjs)에 있고, 화면의 버튼과 AI의 MCP 도구가 같은 기능을 부릅니다. 여기에 기능을 하나 추가하면 AI도 바로 쓸 수 있습니다.

- [CLAUDE.md](CLAUDE.md): 코드 구조와 화면 디자인 원칙
- [GUIDE.md](GUIDE.md): 연결된 AI가 읽는 사용 설명서

```bash
node --test test.mjs
```

## 라이선스

코드는 [MIT](LICENSE)입니다. `web/fonts/`의 글꼴은 각자의 오픈 라이선스를 따르고, 글꼴마다 폴더 안에 라이선스 파일이 있습니다.
