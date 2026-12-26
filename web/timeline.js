// 타임라인: 그리기, 끌기, 자석, 확대, 고른 클립
import { clamp, kind, label, speed, fit, trimLimit, pushed, levelAt } from './shared.js'
import { calm, GLIDE, $, S, el, url, round, say } from './core.js'
import { length, F, nominal, unit, meter, beat, bar1, clock, track, free, frameNow, snap, find, span } from './model.js'
import { act } from './edit.js'
import { head, tellView, seek, sourceEnd, needle, playOnly } from './player.js'
import { graph } from './levels.js'

function redraw() { // 컷이 새 자리로 미끄러진다. 새 컷은 떠오르고, 빠진 컷은 사라진다
  if (calm.matches || document.hidden) return draw()
  const old = new Map([...document.querySelectorAll('.item')].map(e => [e.dataset.id, { e, left: e.offsetLeft, width: e.offsetWidth, row: e.parentElement.dataset.track }])), first = !old.size
  const off = new Set([...document.querySelectorAll('.track.off')].map(e => e.dataset.track)); draw()
  for (const e of document.querySelectorAll('#rows .track')) if (e.classList.contains('off') !== off.has(e.dataset.track)) e.animate([{ opacity: off.has(e.dataset.track) ? .3 : 1 }, {}], { duration: 320, easing: GLIDE })
  for (const e of document.querySelectorAll('.item')) {
    const o = old.get(e.dataset.id); old.delete(e.dataset.id)
    if (!o) { if (!first) e.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: GLIDE }); continue }
    if (Math.abs(o.left - e.offsetLeft) > 1 || Math.abs(o.width - e.offsetWidth) > 1) e.animate([{ left: o.left + 'px', width: o.width + 'px' }, { left: e.style.left, width: e.style.width }], { duration: 420, easing: GLIDE })
  }
  for (const o of old.values()) { const row = document.querySelector(`[data-track="${CSS.escape(o.row)}"]`); if (!row) continue; o.e.removeAttribute('data-id'); o.e.classList.add('gone'); row.append(o.e); o.e.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.88)' }], { duration: 240, easing: 'ease-out', fill: 'forwards' }).finished.finally(() => o.e.remove()) }
}
let glideTimer
function glide() { if (calm.matches) return; $('head').classList.add('glide'); clearTimeout(glideTimer); glideTimer = setTimeout(() => $('head').classList.remove('glide'), 280) }
function shape() { const r = S.project.width / S.project.height; document.body.style.setProperty('--ratio', r); 
  document.body.classList.toggle('tall', $('stage').clientWidth < 1060) } // 미리보기가 좁으면 재생 줄이 끝까지 쓴다
const bare = t => t.type === 'text' && !t.items.length // 빈 글자 트랙은 자리를 차지하지 않는다
const laneClass = t => `track ${t.type}${t.hidden ? ' off' : ''}${bare(t) ? ' bare' : ''}${laneNow() === t ? ' sel' : ''}`
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="line" d="M9 6.700Q10.400 6.200 12 6.200Q17.500 6.200 20.800 12Q17.500 17.800 12 17.800Q6.500 17.800 3.200 12Q4.500 9.700 6.300 8.200"/><path class="o" d="M9.700 12A2.300 2.300 0 1 0 12 9.700"/><path class="x" d="M5 19L19 5"/></svg>'
const TEE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="line" d="M5.500 8.500V5.500H14.500M17.500 5.500H18.500V8.500M9.500 18.500H14.500"/><path class="o" d="M12 5.500V18.500"/><path class="x" d="M5 19L19 5"/></svg>' // 글자 트랙
const EAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="line" d="M12.500 8.500V5L8 9H4.500V15H8L12.500 19V15.500"/><path class="o" d="M16 9.500A3.700 3.700 0 0 1 16 14.500M18.800 7A7.500 7.500 0 0 1 18.800 17"/><path class="x" d="M16.500 9.700L21 14.300M21 9.700L16.500 14.300"/></svg>'
// 트랙도 클립처럼 눌러서 고르고, 재생 줄의 '트랙 빼기'나 Delete로 뺀다. 클립이 있어도 빠지고 되돌리기로 돌아온다
let lane = null
const laneNow = () => { const t = S.project?.tracks.find(t => t.id === lane); return t && movable(t) ? t : null }
function selectLane(id) { lane = id; select(null, true) }
function removeLane() { const t = laneNow(); lane = null; if (t) act('remove_track', { track: t.id, clips: true }) }
function lanes() { // 트랙마다 끄고 켜는 단추.
  $('lanes').replaceChildren(...S.project.tracks.map(t => { const b = el('button', { title: `${t.name} ${t.hidden ? '켜기' : '끄기'}${movable(t) ? '. 위아래로 끌면 순서가 바뀐다' : ''}`, innerHTML: { audio: EAR, text: TEE }[t.type] || EYE, onclick: () => { if (!lifted) act('set_track', { track: t.id, hidden: !t.hidden }) } }); b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', !t.hidden); const row = el('div', { className: laneClass(t) }); row.dataset.lane = t.id; if (movable(t)) row.onpointerdown = ev => lift(ev, t)
    row.onclick = e => { if (!lifted && !e.target.closest('button')) t.id === lane ? select(null) : selectLane(t.id) } // 아이콘 위아래를 누르면 트랙만 고른다
    row.append(b); return row }))
  slideLanes()
}
function slideLanes() { // 트랙이 많으면 위아래로 넘긴다. 왼쪽 단추도 같이 움직이고, 아래에 더 있으면 끝이 흐려진다
  const s = $('scroll'); $('lanes').scrollTop = s.scrollTop; $('timeline').classList.toggle('more', s.scrollTop + s.clientHeight < s.scrollHeight - 2)
}
$('lanes').addEventListener('wheel', e => { $('scroll').scrollTop += e.deltaY }, { passive: true })
$('grow').onclick = () => { // 크게 보기: 이때만 위 화면이 줄어든다
  const on = document.body.classList.toggle('big'); $('grow').setAttribute('aria-pressed', on); $('grow').title = on ? '타임라인 원래 크기로' : '타임라인 크게 보기'; $('grow').setAttribute('aria-label', $('grow').title)
  document.body.classList.add('reshape'); setTimeout(() => { document.body.classList.remove('reshape'); if (S.project) setScale($('zoom').value) }, 520)
}
const movable = t => S.project.tracks.filter(x => x.type === t.type && !bare(x)).length > 1
let lifted = false
function lift(ev, t) { // 트랙을 통째로 끌어서 위아래 순서를 바꾼다
  if (ev.button) return; lifted = false; const parts = id => document.querySelectorAll(`#timeline [data-track="${CSS.escape(id)}"], #lanes [data-lane="${CSS.escape(id)}"]`)
  const same = S.project.tracks.filter(x => x.type === t.type && !bare(x)), from = same.indexOf(t), row = parts(t.id)[0], s0 = $('scroll').scrollTop, step = same.length > 1 ? Math.abs(parts(same[1].id)[0].offsetTop - parts(same[0].id)[0].offsetTop) : row.offsetHeight + 4, y0 = ev.clientY; let to = from
  const slide = (id, y) => parts(id).forEach(e => e.style.transform = y ? `translateY(${y}px)` : '')
  drag(ev, (_, e) => {
    const dy = clamp(e.clientY - y0 + $('scroll').scrollTop - s0, -from * step, (same.length - 1 - from) * step); if (!lifted && Math.abs(dy) < 5) return
    if (!lifted) { lifted = true; same.forEach(x => parts(x.id).forEach(e => e.classList.add(x === t ? 'lift' : 'yield'))) }
    to = from + Math.round(dy / step); slide(t.id, dy); same.forEach((x, n) => { if (x !== t) slide(x.id, n > from && n <= to ? -step : n < from && n >= to ? step : 0) })
  }, cancelled => {
    if (!lifted) return; setTimeout(() => lifted = false); if (cancelled || to === from) return draw()
    slide(t.id, (to - from) * step); act('set_track', { track: t.id, position: S.project.tracks.filter(x => x.type === t.type).indexOf(same[to]) + 1 })
  }, true)
}
function laneAt(y, type) { // 그 높이에 있는 트랙. 종류가 다르거나 트랙 밖이면 가장 가까운 같은 종류의 트랙
  const far = t => { const r = document.querySelector(`#rows [data-track="${CSS.escape(t.id)}"]`).getBoundingClientRect(); return r.height ? Math.max(r.top - y, y - r.bottom, 0) : Infinity }
  return S.project.tracks.filter(t => t.type === type).reduce((a, b) => far(b) < far(a) ? b : a)
}
function draw() {
  shape()
  $('canvas').style.width = breadth() + 'px'
  $('rows').replaceChildren(...S.project.tracks.map(t => { const row = el('div', { className: laneClass(t) }); row.dataset.track = t.id; row.append(...t.items.map(i => block(t, i))); return row }))
  lanes(); ruler(); waves(); inspect(); head()
}
function block(t, i) {
  const e = el('div', { className: 'item' + (S.selected === i.id ? ' sel' : '') + (i.src || i.lines ? '' : ' wait'), title: label(i) }, el('b', { textContent: label(i) })); e.dataset.id = i.id; place(e, i)
  if (t.type === 'video' && i.src) e.style.backgroundImage = `url("${url('thumb', i.src, '&t=' + round(((i.in || 0) + (i.out ?? (i.in || 0))) / 2 / F()) + '&h=360')}")`
  if (t.type === 'audio') e.prepend(el('canvas', { height: 48 }))
  e.onpointerdown = ev => t.type !== 'audio' && ev.clientX > e.getBoundingClientRect().right - 9 ? trim(ev, t, i) : pick(ev, t, i, e) // 맨 끝의 틈을 잡아도 자르기
  if (t.type !== 'audio') { const h = el('div', { className: 'edge' }); h.onpointerdown = ev => trim(ev, t, i); e.append(h) }
  graph(t, i, e); return e
}
const place = (e, i) => { e.style.left = i.start * S.scale + 'px'; e.style.width = Math.max(2, (i.end - i.start) * S.scale) + 'px' }
function ruler() {
  const c = $('ruler'), w = $('scroll').clientWidth, d = devicePixelRatio, x0 = $('scroll').scrollLeft, g = c.getContext('2d')
  c.width = w * d; c.height = 34 * d; c.style.width = w + 'px'; c.style.height = '34px'; g.scale(d, d); g.font = '11px Outfit,"Asta Sans",system-ui'
  // 눈금은 세 단계: 숫자가 붙는 큰 눈금, 그 사이 눈금, 확대했을 때의 잔눈금(끝까지 확대하면 1프레임)
  const px = f => f * S.scale, one = nominal(), view = unit(), parts = Array.from({ length: one }, (_, n) => n + 1).filter(n => one % n === 0), tens = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
  let zero = 0, major, minor, tiny = 0, name
  if (view === 'bar') { // 마디마다 숫자, 마디 안은 박자만큼 나눈 칸
    const [per] = meter(), bar = beat() * per, many = [1, 2, 4, 8, 16, 32, 64, 128].find(n => px(bar * n) >= 38) ?? 256; zero = bar1(); major = bar * many; minor = many > 1 && px(bar) >= 5 ? bar : 0; if (px(beat()) >= 5) { minor = beat() }
    name = n => String(n * many + 1)
    if (px(beat()) >= 46) { major = beat(); minor = 0; tiny = px(beat() / 4) >= 7 ? beat() / 4 : 0; name = n => n % per ? `${Math.floor(n / per) + 1}.${n % per + 1}` : String(n / per + 1) }
  } else if (view === 'frame') { // 프레임 번호. 1초를 나누는 수로만 끊는다
    const steps = [...parts, ...tens.slice(1).map(n => n * one)]; major = steps.find(n => px(n) >= 48) ?? 7200 * one; minor = steps.find(n => px(n) >= 6 && major % n === 0) ?? major; name = n => String(n * major)
  } else { major = one * (tens.find(n => px(one * n) >= 38) ?? 7200); minor = px(one) >= 5 ? one : major / 5; tiny = parts.find(n => n < one && px(n) >= 7) ?? 0; name = n => clock(n * major / one).slice(0, -2) }
  const from = step => Math.max(0, Math.floor((x0 / S.scale - zero) / step))
  const line = (step, top, color) => { g.fillStyle = color; for (let n = from(step); step; n++) { const x = px(zero + n * step) - x0; if (x > w) break; g.fillRect(Math.round(x * d) / d, top, 1, 34 - top) } }
  line(tiny, 29, '#b4b6bc'); line(minor, 25, '#8f9198'); line(major, 20, '#6d6f77'); if (view === 'bar') line(beat() * meter()[0], 17, '#55575e')
  g.fillStyle = '#55575e'
  for (let n = from(major); ; n++) { const x = px(zero + n * major) - x0; if (x > w + 20) break; const text = name(n); g.fillText(text, n || zero ? x - g.measureText(text).width / 2 : x, 11) }
}
const waveData = new Map()
const peaksOf = src => { const key = S.current + src; if (!waveData.has(key)) waveData.set(key, fetch(url('peaks', src)).then(r => r.ok ? r.json() : null).catch(() => null)); return waveData.get(key) }
async function waveIcon(c, src) { // 소스 목록의 파형: 파일 전체를 막대로
  const data = await peaksOf(src); if (!data) return
  const w = c.clientWidth || 260, h = c.clientHeight || 64, d = devicePixelRatio, g = c.getContext('2d'), n = Math.floor(w / 4), max = Math.max(1, ...data.peaks); c.width = w * d; c.height = h * d; g.scale(d, d); g.fillStyle = '#6d6f77'
  for (let k = 0; k < n; k++) { const part = data.peaks.slice(Math.floor(k * data.peaks.length / n), Math.max(Math.floor(k * data.peaks.length / n) + 1, Math.floor((k + 1) * data.peaks.length / n))), v = Math.max(2, Math.max(0, ...part) / max * (h - 20)); g.beginPath(); g.roundRect(k * 4 + 1, (h - v) / 2, 2.4, v, 1.2); g.fill() }
}
async function waves() {
  for (const i of track('audio')?.items || []) {
    const data = await peaksOf(i.src), box = document.querySelector(`.audio [data-id="${CSS.escape(i.id)}"]`), c = box?.querySelector('canvas'); if (!c || !data) continue
    const w = Math.min(box.clientWidth, $('scroll').clientWidth), off = clamp($('scroll').scrollLeft - i.start * S.scale, 0, box.clientWidth - w), g = c.getContext('2d')
    c.width = w; c.style.width = w + 'px'; g.fillStyle = '#85878d'
    for (let x = 0; x < w; x += 2) { const a = Math.floor(((x + off) / S.scale + (i.in || 0)) / F() * data.perSecond), b = Math.max(a + 1, Math.floor(((x + 2 + off) / S.scale + (i.in || 0)) / F() * data.perSecond)), h = Math.max(0, ...data.peaks.slice(a, b)) * .46 * levelAt(i, 'volume', (x + off) / S.scale); g.fillRect(x, 24 - h / 2, 1.5, Math.max(1, h)) }
  }
}
function select(id, keep = false) { if (!keep) lane = null; S.selected = id; document.querySelectorAll('#rows .track').forEach(e => e.classList.toggle('sel', !!laneNow() && e.dataset.track === lane)); document.querySelectorAll('.item').forEach(e => e.classList.toggle('sel', e.dataset.id === id)); inspect(); tellView() }
function drag(ev, move, done, rows = false) { // 끌기 공통 처리. rows면 위아래 끝에 가까이 댔을 때 트랙이 넘어간다
  ev.preventDefault(); ev.stopPropagation(); S.dragging = true
  document.activeElement?.blur() // 단축키가 방금 누른 버튼으로 가지 않게
  const x0 = ev.clientX, s0 = $('scroll').scrollLeft, onMove = e => { last = e; move((e.clientX - x0 + $('scroll').scrollLeft - s0) / S.scale, e) }; let last = null, turning = 0
  const turn = () => { turning = requestAnimationFrame(turn); if (!last) return; const s = $('scroll'), r = s.getBoundingClientRect(), y = last.clientY, by = y < r.top + 46 ? -5 : y > r.bottom - 14 ? 5 : 0, was = s.scrollTop; if (by) { s.scrollTop += by; if (s.scrollTop !== was) onMove(last) } }; if (rows) turn()
  const end = e => { cancelAnimationFrame(turning); removeEventListener('pointermove', onMove); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); S.dragging = false; done(e.type === 'pointercancel') }
  addEventListener('pointermove', onMove); addEventListener('pointerup', end); addEventListener('pointercancel', end)
}
const edges = skip => [0, ...S.project.tracks.filter(t => !t.hidden).flatMap(t => t.items).filter(i => i !== skip).flatMap(i => [i.start, i.end])]
function magnet(t, list, px = 11) { if (free) return null; let best = null, d = px / S.scale; for (const e of list) { const g = Math.abs(e - t); if (g < d) { d = g; best = e } } return best }
const GLOW = [{ '--glow': 0, easing: 'ease-in' }, { '--glow': .95, offset: .15, easing: 'cubic-bezier(.3,.1,.3,1)' }, { '--glow': 0 }] // 확대 막대와 같은 박자
let guided = null
function guide(t) { // 붙은 경계를 선으로 보여 준다
  const g = $('guide'); if (t != null) g.style.left = $('scroll').offsetLeft + t * S.scale - $('scroll').scrollLeft + 'px'
  g.classList.toggle('on', t != null); if (t != null && t !== guided && !calm.matches) g.animate(GLOW, { duration: 950 }); guided = t
}
let caught = null
function seekSnap(raw) { // 플레이헤드를 옮길 때
  const m = magnet(raw, edges(null), 9); seek(m ?? raw); if (m != null && m !== caught && !calm.matches) $('head').animate(GLOW, { duration: 950 }); caught = m
}
function pick(ev, t, i, e) {
  if (ev.button) return; const again = S.selected === i.id; if (t.type === 'audio') return again ? select(null) : (select(i.id), seek(i.start))
  select(i.id)
  const len = i.end - i.start; let start = i.start, other = null, moved = false, to = t
  drag(ev, (dx, m) => {
    if (!moved && Math.abs(dx * S.scale) < 4 && laneAt(m.clientY, t.type) === t) return; moved = true; e.classList.add('drag')
    const raw = i.start + dx, mid = raw + len / 2, home = e.parentElement; to = laneAt(m.clientY, t.type); if (home.dataset.track !== to.id) { home.querySelectorAll('.swap').forEach(o => o.classList.remove('swap')); document.querySelector(`#rows [data-track="${CSS.escape(to.id)}"]`).append(e) }
    const list = [...edges(i), frameNow(), ...(to === t ? [] : [i.start])], a = magnet(raw, list), b = magnet(raw + len, list); let at = null
    other = to === t && t.items.find(o => o !== i && o.start <= mid && mid < o.end) || null // 같은 트랙에서는 자리를 맞바꾼다
    if (a != null && (b == null || Math.abs(a - raw) <= Math.abs(b - raw - len))) { start = a; at = a } else if (b != null && b >= len) { start = b - len; at = b } else start = snap(raw)
    const hits = s => to.items.find(o => o !== i && o.start < s + len && s < o.end), hit = !other && hits(start)
    if (hit) { const front = mid < (hit.start + hit.end) / 2, s = front ? hit.start - len : hit.end; if (s >= 0 && !hits(s)) { start = s; at = front ? hit.start : hit.end } } // 살짝 겹치면 옆 클립에 붙인다
    place(e, { start, end: start + len }); guide(other ? null : at)
    e.parentElement.querySelectorAll('.item').forEach(o => o.classList.toggle('swap', o.dataset.id === other?.id))
  }, cancelled => {
    guide(null); if (cancelled) return redraw(); if (!moved) return again ? select(null) : seek(i.start) // 누르면 그 클립 맨 앞으로, 고른 클립을 한 번 더 누르면 선택이 풀린다
    if (other) return act('swap_clips', { a: i.id, b: other.id })
    if (to.items.some(o => o !== i && o.start < start + len && start < o.end)) { redraw(); return say('다른 컷과 겹치는 자리입니다', true) }
    if (start === i.start && to === t) return redraw(); act('move_clip', { clip: i.id, at: start, ...(to !== t && { track: to.id }) }, false)
  }, true)
}
function trim(ev, t, i) { // 붙어 있는 다음 컷은 같이 밀어서 빈틈이 안 생기게
  if (ev.button) return; select(i.id); let end = i.end
  const { next, wall } = trimLimit(t, i, sourceEnd(i))
  const list = [...edges(i), frameNow()].filter(e => e !== i.end)
  drag(ev, dx => { const m = magnet(i.end + dx, list); end = clamp(m ?? snap(i.end + dx), i.start + 1, wall); guide(m != null && end === m ? m : null); const q = id => document.querySelector(`[data-id="${CSS.escape(id)}"]`); place(q(i.id), { start: i.start, end }); if (next) place(q(next.id), { start: pushed(next, end), end: next.end }) },
    cancelled => { guide(null); if (cancelled || end === i.end) return redraw(); act('trim_clip', { clip: i.id, end }, false) })
}
const pressed = { at: -1e9, time: 0 }
$('ruler').ondblclick = () => { const x = $('scroll').scrollLeft; seek(pressed.time); $('scroll').scrollLeft = x; tellView(); zoomTo(0) } // 두 번 누르면 전체 보기로. 첫 번째 누름에 옮겨 간 플레이헤드는 있던 자리로 돌려놓는다
$('ruler').onpointerdown = ev => { // 누르면 그 자리로 간다. 누른 채 끌면 잡은 자리가 손을 따라온다: 좌우는 스크롤, 아래는 확대, 위는 축소. 플레이헤드를 잡고 끌면 플레이헤드가 움직인다
  if (!S.project || ev.button) return; if (ev.timeStamp - pressed.at > 500) pressed.time = S.time; pressed.at = ev.timeStamp; caught = null; const s = $('scroll'), left = s.getBoundingClientRect().left, frame = x => (x - left + s.scrollLeft) / S.scale, go = x => seekSnap(frame(x))
  if (Math.abs(frame(ev.clientX) - S.time) * S.scale < 8) return drag(ev, (_, e) => go(e.clientX), () => tellView())
  const held = frame(ev.clientX), v = Number($('zoom').value), from = Math.sign(v) * Math.max(0, Math.abs(v) - SNAP) / (100 - SNAP) * 100 // 붙는 폭을 뺀 진짜 확대 정도
  let moved = false, y0 = null
  drag(ev, (_, e) => {
    const y = e.clientY - ev.clientY; if (!moved && Math.hypot(e.clientX - ev.clientX, y) < 4) return; moved = true; document.body.classList.add('grabbing')
    if (y0 == null && Math.abs(y) > 10) y0 = ev.clientY + Math.sign(y) * 10 // 옆으로 넘기다가 손이 조금 흔들려도 확대되지 않는다
    if (y0 != null) { const to = clamp(from + (e.clientY - y0) * .5, -100, 100), near = Math.abs(to) < 3; snapped = near; $('zoom').value = near ? 0 : Math.sign(to) * (SNAP + Math.abs(to) * (100 - SNAP) / 100); setScale($('zoom').value) }
    s.scrollLeft = held * S.scale - (e.clientX - left)
  }, cancelled => { document.body.classList.remove('grabbing'); if (!moved && !cancelled) go(ev.clientX); tellView() })
}
$('addlane').onclick = () => { if (S.project) { $('scroll').scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' }); act('add_track', { type: 'video' }) } }
$('scroll').onscroll = () => { if (!S.project) return; ruler(); waves(); needle(); slideLanes() }
let zooming, goal = null // goal: 가고 있는 확대 정도. 빠르게 여러 번 눌러도 누른 만큼 간다
function zoomBy(d) { // 버튼과 키보드로 바꿀 때는 부드럽게
  const steps = [-100, -80, -60, -40, 0, 40, 60, 80, 100], from = goal ?? Number($('zoom').value); zoomTo(d < 0 ? steps.findLast(x => x < from - 1) ?? -100 : steps.find(x => x > from + 1) ?? 100)
}
let sliding; const headAt = () => S.time * S.scale - $('scroll').scrollLeft // 플레이헤드가 화면의 어디에 있는지(픽셀)
function headToMiddle() { // 막대를 끌 때: 바뀌는 동안 플레이헤드가 가운데로 미끄러져 온다
  cancelAnimationFrame(sliding); const s = $('scroll'), x = headAt(), t0 = performance.now()
  const run = () => { const p = calm.matches ? 1 : Math.min(1, (performance.now() - t0) / 260), e = 1 - (1 - p) ** 3; s.scrollLeft = S.time * S.scale - x - (s.clientWidth / 2 - x) * e; if (p < 1) sliding = requestAnimationFrame(run) }; run()
}
function breadth() { const w = length() * S.scale, room = $('scroll').clientWidth; return w + (w > room + 1 ? Math.max(200, room / 2) : 200) } // 확대했을 때는 맨 끝도 가운데로 올 수 있게 뒤를 비워 둔다
function zoomTo(to) {
  if (!S.project) return; cancelAnimationFrame(zooming); cancelAnimationFrame(sliding); const s = $('scroll'), x = headAt(), from = Number($('zoom').value), first = $('scroll').scrollLeft / S.scale, t0 = performance.now() // first: 화면 왼쪽 끝의 프레임. 전체 보기로 갈 때는 맨 앞까지 같이 넘어가고, 나머지는 플레이헤드가 가운데로 온다
  const run = () => { const p = calm.matches ? 1 : Math.min(1, (performance.now() - t0) / 260), e = 1 - (1 - p) ** 3, v = from + (to - from) * e; $('zoom').value = v; setScale(v); goal = p < 1 ? to : null; s.scrollLeft = to === 0 ? first * (1 - e) * S.scale : S.time * S.scale - x - (s.clientWidth / 2 - x) * e; if (p < 1) zooming = requestAnimationFrame(run); else snapped = to === 0 }; run()
}
// 막대 가운데(0)는 전체 보기, 오른쪽은 확대, 왼쪽은 5분의 1까지 축소
// 가운데 근처(±SNAP)는 전부 전체 보기로 붙는다. 붙은 자리에서 빠져나와도 화면이 튀지 않게 그만큼 빼고 계산한다
const SNAP = 18
function setScale(v) { cancelAnimationFrame(zooming); goal = null; v = Number(v); const raw = v; v = Math.sign(v) * Math.max(0, Math.abs(v) - SNAP) / (100 - SNAP) * 100; $('zoom').style.setProperty('--a', 50 + Math.min(0, raw) / 2 + '%'); $('zoom').style.setProperty('--b', 50 + Math.max(0, raw) / 2 + '%'); const keep = S.time * S.scale - $('scroll').scrollLeft, fit = $('scroll').clientWidth / length(); S.scale = v < 0 ? fit * .2 ** (-v / 100) : fit * (Math.max(10, fit * 4) / fit) ** (v / 100); $('canvas').style.width = breadth() + 'px'; $('scroll').scrollLeft = S.time * S.scale - keep; draw() }
const info = { name: el('b'), facts: el('span'), play: el('button', { textContent: '이 컷만 재생' }), drop: el('button', { textContent: '빼기' }) }
$('inspector').append(...Object.values(info).map((x, n) => { const s = el('div', { className: 'slot' }, x); s.style.setProperty('--n', n); return s }))
info.play.onclick = () => { const i = find(S.selected); if (i) playOnly(i) }
info.drop.onclick = () => S.selected ? remove(S.selected) : removeLane()
function roll(node, text) { // 옛 글자는 위로 나가고 새 글자가 아래에서 올라온다
  if (node.dataset.text === text) return; const old = node.dataset.text, w0 = node.offsetWidth; node.dataset.text = node.title = text
  const next = el('i', { textContent: text }); node.replaceChildren(next); if (!old || calm.matches || !$('inspector').classList.contains('show')) return
  const w1 = node.offsetWidth, gone = el('i', { textContent: old, className: 'gone' }); node.append(gone); const o = { duration: 460, easing: GLIDE }
  node.animate([{ width: w0 + 'px' }, { width: w1 + 'px' }], o); next.animate([{ transform: 'translateY(105%)', opacity: 0 }, { transform: 'none', opacity: 1 }], o)
  gone.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-105%)', opacity: 0 }], { ...o, fill: 'forwards' }).finished.then(() => gone.remove(), () => gone.remove())
}
function fades(i) { const s = i.volume || i.light || {}; return [(s.in || s.out) && '페이드', (i.volume?.points || i.light?.points) && '곡선'].filter(Boolean).join(', ') }
function inspect() {
  const i = S.selected && find(S.selected), t = !i && laneNow(), box = $('inspector'); box.inert = !i && !t; if (!i && !t) return box.classList.remove('show')
  info.play.parentElement.hidden = !!t; info.drop.textContent = t ? '트랙 빼기' : '빼기'
  if (t) { roll(info.name, t.name); roll(info.facts, t.items.length ? `클립 ${t.items.length}개` : '비어 있음'); return box.classList.add('show') }
  roll(info.name, label(i)); roll(info.facts, [span(i.end - i.start), i.src && kind(i.src) === 'video' && Math.abs(speed(i) - 1) > .01 && speed(i).toFixed(2) + '배속', (i.src || i.lines) && fades(i), i.src && i.note].filter(Boolean).join(', '))
  box.classList.add('show')
}
$('rows').addEventListener('pointerdown', e => { if (e.button || e.target.closest('.item')) return; const id = e.target.closest('[data-track]')?.dataset.track; id && id !== lane ? selectLane(id) : select(null) }) // 빈 곳을 누르면 그 트랙을 고르고, 한 번 더 누르면 풀린다
const remove = id => act('remove_clip', { clip: id })
let snapped = true
$('zoom').oninput = e => { cancelAnimationFrame(zooming); const raw = Number(e.target.value), near = Math.abs(raw) < SNAP; if (near) e.target.value = 0
  if (near !== snapped && !calm.matches) { // 붙거나 떨어질 때 손잡이가 순간이동하지 않고 미끄러진다
    const gap = (near ? raw : -raw) / 200 * ($('zoom').clientWidth - 12)
    $('zoom').animate([{ '--dx': gap + 'px' }, { '--dx': '0px' }], { duration: 150, easing: 'cubic-bezier(.3,0,.1,1)' })
    if (near) $('zoom').animate([{ '--glow': 0, easing: 'ease-in' }, { '--glow': .95, offset: .15, easing: 'cubic-bezier(.3,.1,.3,1)' }, { '--glow': 0 }], { duration: 950 }) // 붙는 순간(0.15초)에 빛도 최고가 되고, 사라질 때만 부드럽게
  }
  const fits = near && !snapped; snapped = near; if (S.project) { setScale(e.target.value); if (fits) { cancelAnimationFrame(sliding); $('scroll').scrollLeft = 0 } else if (!near) headToMiddle() } };
 $('zoomout').onclick = () => zoomBy(-1);
 $('zoomin').onclick = () => zoomBy(1);
 addEventListener('resize', () => S.project && setScale($('zoom').value))

export { ruler, shape, laneAt, redraw, glide, draw, waveIcon, edges, magnet, setScale, remove, removeLane, select, zoomBy, zoomTo }
