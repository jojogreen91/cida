// 시작: 단축키, 서버 소식, 처음 열기
import { S, say, api } from './core.js'
import { snap, frameNow, beat, nominal, unit } from './model.js'
import { act, still, load } from './edit.js'
import { setPlaying, seek, show } from './player.js'
import { remove, removeLane } from './timeline.js'
import { media } from './sources.js'
import { open, list, home, work } from './projects.js'
import { checkRender } from './render.js'
import { showAI } from './ai.js'
import { docsChanged } from './docs.js'
import { SCREEN } from './screen.js'

addEventListener('keydown', e => {
  if (!S.project || document.querySelector('dialog[open]') || /^(SELECT|TEXTAREA)$/.test(e.target.tagName) || (e.target.type === 'range' && e.key.startsWith('Arrow'))) return
  const key = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey
  if (mod && key === 'z') { e.preventDefault(); return act(e.shiftKey ? 'redo' : 'undo') }
  if (mod) return
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setPlaying(!S.playing) }
  if (key === 'arrowleft' || key === 'arrowright') { e.preventDefault(); const dir = key === 'arrowleft' ? -1 : 1; seek(e.shiftKey ? snap(frameNow() + dir * (unit() === 'bar' ? beat() : nominal())) : frameNow() + dir) } // 한 프레임씩, Shift는 1초(마디 눈금이면 한 박)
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
