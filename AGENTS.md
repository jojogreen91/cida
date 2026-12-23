# CIDA

영상 작업을 눈으로 보는 창과, AI가 편집하는 도구(MCP). 필요한 것: Node 22 이상, ffmpeg, 자막 렌더링에는 Chrome. 지금은 맥에서만 확인했다.

- 켜기: `node server.mjs` → http://localhost:4777 (`PORT`로 바꾼다)
- **CIDA로 영상을 만들려면**: MCP 서버 `cida`를 쓴다. 쓰는 방법은 `GUIDE.md`(`read_guide` 도구로도 나온다).
  도구가 안 보이면 사용자에게 물어보고 등록한다: `node setup.mjs claude` (`codex`, `gemini`도 된다). 그 밖의 프로그램은 stdio 명령 `node <이 폴더>/mcp.mjs`나 주소 `http://localhost:4777/mcp`를 그 프로그램의 MCP 설정에 넣는다. stdio로 붙으면 CIDA가 꺼져 있어도 켜진다. 등록한 뒤 새 대화부터 보인다.
- **CIDA 자체를 고치려면**: `CLAUDE.md`를 읽는다.
