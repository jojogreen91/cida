// 편집: 화면은 직접 고치지 않는다. 서버의 기능(actions.mjs)을 부르고, 돌아온 결과를 그린다. AI도 같은 기능을 쓴다
import { rateOf } from './shared.js'
import { api, S, $, say } from './core.js'
import { items } from './model.js'
import { learn, seek } from './player.js'
import { setScale, redraw, draw, shape } from './timeline.js'

async function load(first = false) {
  const before = first ? null : new Map(items().map(i => [i.id, JSON.stringify(i)]))
  const r = await request('get_project', { project: S.current }); if (!first && r.rev === S.rev) return
  const wasEmpty = before?.size === 0, was = S.project?.fps; S.project = r.project; S.rev = r.rev; if (before) rescale(was)
  shape()
  learn(); if (wasEmpty) setScale($('zoom').value); else if (before) redraw(); else draw()
  seek(S.time)
  if (before) {
    const changed = items().filter(i => before.get(i.id) !== JSON.stringify(i))
    changed.forEach(i => document.querySelector(`[data-id="${CSS.escape(i.id)}"]`)?.classList.add('changed'))
    const s = $('scroll'), seen = i => i.end * S.scale > s.scrollLeft && i.start * S.scale < s.scrollLeft + s.clientWidth
    if (!S.playing && changed.length && !changed.some(seen)) s.scrollLeft = changed[0].start * S.scale - 60
    say(changed.length ? `${changed.length}곳 변경` : '변경됨')
  }
}
const request = (name, args = {}) => api('do/' + name, { method: 'POST', data: args })
async function still() { while (S.dragging) await new Promise(r => setTimeout(r, 100)) } // 끌고 있는 동안에는 다시 그리지 않는다
function act(name, args = {}, tellNote = true) {
  const id = S.current
  const job = S.saving.then(async () => {
    const r = await request(name, { project: id, ...args }); await still(); if (S.current !== id) return r
    const was = S.project.fps; S.project = r.project; S.rev = r.rev; rescale(was); learn(); redraw(); seek(S.time); if (tellNote && r.note) say(r.note); return r
  }).catch(async e => { await still(); if (S.current === id && S.project) redraw(); say(e.message, true); return null })
  S.saving = job; return job
}
function rescale(was) { const k = rateOf(S.project.fps) / rateOf(was); if (k !== 1) { S.time = Math.round(S.time * k); S.scale /= k } }

export { load, request, still, act }
