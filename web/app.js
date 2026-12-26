// 시작: 단축키, 서버 소식, 처음 열기
import { S, say, api } from './core.js'
import { frameNow, nominal } from './model.js'
import { act, still, load } from './edit.js'
import { setPlaying, seek, show, toggleFull } from './player.js'
import { remove, removeLane, zoomBy, zoomTo } from './timeline.js'
import { media } from './sources.js'
import { open, list, home, work } from './projects.js'
import { checkRender } from './render.js'
import { showAI } from './ai.js'
import { docsChanged } from './docs.js'
import { SCREEN } from './screen.js'

let tabbed = false; addEventListener('pointerdown', () => tabbed = false, true)
addEventListener('keydown', e => {
  if (e.key === 'Tab') tabbed = true
  if (!S.project || document.querySelector('dialog[open]') || /^(SELECT|TEXTAREA)$/.test(e.target.tagName) || (tabbed && e.target.type === 'range' && e.key.startsWith('Arrow'))) return // 마우스로 만진 막대는 방향키를 가져가지 않는다. Tab으로 고른 막대만 방향키로 움직인다
  const key = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey
  if (mod && key === 'z') { e.preventDefault(); return act(e.shiftKey ? 'redo' : 'undo') }
  if (mod) return
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setPlaying(!S.playing) }
  if (e.code === 'KeyF' && !e.shiftKey && !e.altKey && !e.repeat) { e.preventDefault(); toggleFull() } // 전체 화면을 켜고 끈다. 자리로 봐서 한글 입력일 때(ㄹ)도 된다
  if (/^(Equal|NumpadAdd|Minus|NumpadSubtract)$/.test(e.code)) { e.preventDefault(); zoomBy(/Add|Equal/.test(e.code) ? 1 : -1) } // + −는 타임라인 확대와 축소
  if (key === 'enter' && e.shiftKey) { e.preventDefault(); return zoomTo(0) } // 타임라인 전체 보기로. 플레이헤드는 그대로다
  if (key === 'enter' && !e.repeat && !(tabbed && e.target.tagName === 'BUTTON')) { e.preventDefault(); seek(0) } // 맨 앞으로. 재생 중이면 처음부터 이어서 재생된다. 마우스로 눌렀던 버튼은 다시 눌리지 않고, Tab으로 고른 버튼만 엔터로 눌린다
  if (key === 'arrowleft' || key === 'arrowright') { e.preventDefault(); seek(frameNow() + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : nominal())) } // 1초씩, Shift는 한 프레임
  if ((key === 'backspace' || key === 'delete')) S.selected ? remove(S.selected) : removeLane()
})
const events = new EventSource('/api/events')
events.onmessage = async e => {
  const m = JSON.parse(e.data)
  if (m.ai) return showAI()
  if (m.open) return m.open !== S.current && open(m.open) // AI가 열어 달라는 부탁을 받았을 때
  if (m.list && !S.current) return list()
  if (!S.current || m.id !== S.current) return
  if (m.render) return checkRender()
  if (m.docs) return docsChanged()
  if (m.ask) { await SCREEN[m.ask.name]?.(m.ask.args); return api('done/' + m.ask.n, { method: 'POST' }) } // AI가 부탁한 화면 조작
  await still()
  S.saving = S.saving.then(() => load()).catch(e => say(e.message, true)); media().catch(() => {}); work()
}
events.onerror = () => say('연결이 끊겼습니다. CIDA가 켜져 있는지 확인해 주세요', true)
;(location.hash ? open(location.hash.slice(1)) : home()).catch(e => say(e.message, true))
addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id && id !== S.current) open(id) })
setInterval(() => { if (!S.playing && S.project) show() }, 200) // 멈춘 채로 옮겼을 때 그림이 준비되면 바꿔 준다
