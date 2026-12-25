// 화면 조작: 버튼과 단축키도, AI가 부탁한 것(actions.mjs의 '화면 조작')도 여기 있는 것을 쓴다
import { S, $ } from './core.js'
import { find } from './model.js'
import { seek, setPlaying, playOnly, setVolume } from './player.js'
import { select, setScale } from './timeline.js'
import { setRuler } from './units.js'
import { openDocs } from './docs.js'

export const SCREEN = {
  play({ at, clip } = {}) { const i = clip && find(clip); if (i) { select(i.id); return playOnly(i) } if (at != null) { if (S.playing) setPlaying(false); seek(at) } if (!S.playing) setPlaying(true) },
  pause() { if (S.playing) setPlaying(false) },
  go_to({ at }) { if (S.playing) setPlaying(false); seek(at) },
  select_clip({ clip } = {}) { select(clip ?? null); const i = clip && find(clip); if (i) seek(i.start) },
  set_volume({ volume }) { setVolume(volume) },
  set_ruler({ unit }) { setRuler(unit) },
  show_doc({ doc }) { openDocs(doc) }, // 기다리지 않는다. 문서를 읽으려면 서버가 이 부탁을 먼저 끝내야 한다
  set_zoom({ zoom }) { $('zoom').value = zoom; setScale(zoom) },
}
