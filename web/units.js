// 재생 줄의 시간 | 프레임 | 마디: 지금 위치를 보여 주고, 누르거나 좌우로 끌면 눈금이 그 단위로 바뀐다
import { clamp } from './shared.js'
import { S, $, el, calm, GLIDE } from './core.js'
import { unit, frameNow, code, ending, barBeat } from './model.js'
import { ruler } from './timeline.js'
import { ask } from './projects.js'

const box = $('units'), knob = $('unitknob'), buttons = [...box.querySelectorAll('button')], center = b => b.offsetLeft + b.offsetWidth / 2
let shown, sliding = false, slid = false
const digits = (id, text) => { const e = $(id); if (e.dataset.text !== text) { e.dataset.text = text; e.replaceChildren(...text.split(/([\d,]+)/).filter(Boolean).map(x => /\d/.test(x) ? el('b', { textContent: x }) : x)) } } // 숫자만 따로 감싸서 고른 단위일 때 주황으로
const mark = v => { for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.unit === v) }
function settle() { const b = buttons.find(b => b.dataset.unit === shown); if (b && !sliding) { knob.style.left = b.offsetLeft + 'px'; knob.style.width = b.offsetWidth + 'px' } }
function showUnits() {
  const [now, fr] = code(frameNow()); $('now').textContent = now; $('frame-no').textContent = fr; $('total').textContent = '/ ' + code(ending()).join('')
  digits('frames', frameNow().toLocaleString('en-US') + '프레임'); digits('bar', barBeat(frameNow()) || 'BPM')
  if (!sliding && shown !== unit()) { shown = unit(); mark(shown); settle() }
}
function setRuler(v) { // 마디는 BPM이 있어야 하니 없으면 설정을 연다
  if (!S.project) return; if (v === 'bar' && !S.project.grid) { mark(shown); settle(); return ask(true, 'bpm') }
  const same = v === unit(); S.ruler = v; localStorage.setItem('ruler', v); mark(v); showUnits(); settle(); if (same) return
  ruler(); if (!calm.matches) $('ruler').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: GLIDE })
}
for (const b of buttons) b.onclick = () => { b.blur(); if (!slid) setRuler(b.dataset.unit) } // 누른 뒤에도 스페이스가 재생이 되게
box.onpointerdown = ev => {
  if (ev.button || !S.project) return; const x0 = ev.clientX, from = buttons.find(b => b.dataset.unit === shown), first = center(buttons[0]), last = center(buttons.at(-1)); let near = from; slid = false
  const move = e => {
    const dx = e.clientX - x0; if (!sliding && Math.abs(dx) < 5) return; sliding = slid = true; box.classList.add('sliding')
    const x = clamp(center(from) + dx, first, last), n = Math.max(0, buttons.findLastIndex(b => center(b) <= x)), a = buttons[n], b = buttons[n + 1] || a, p = a === b ? 0 : (x - center(a)) / (center(b) - center(a)), w = a.offsetWidth + (b.offsetWidth - a.offsetWidth) * p
    knob.style.width = w + 'px'; knob.style.left = x - w / 2 + 'px'; const now = p < .5 ? a : b; if (now !== near) mark((near = now).dataset.unit)
  }
  const end = e => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); if (!sliding) return
    sliding = false; box.classList.remove('sliding'); setTimeout(() => slid = false); if (e.type === 'pointercancel') { mark(shown); return settle() } setRuler(near.dataset.unit)
  }
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end)
}
const watch = new ResizeObserver(settle); buttons.forEach(b => watch.observe(b)) // 숫자가 길어져도 손잡이가 맞게

export { showUnits, setRuler }
