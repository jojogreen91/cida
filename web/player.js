// 미리보기와 재생. 음악이 기준 시계이고 영상이 거기에 맞춘다
import { clamp, kind, label, speed, levelAt, shownAt, shownCuts } from './shared.js'
import { el, url, say, $, S, api } from './core.js'
import { F, items, track, at, frameNow, code, barBeat, length, find } from './model.js'
import { glide } from './timeline.js'
import { showUnits } from './units.js'

const audio = new Audio();
 audio.preload = 'auto'; audio.gain = 1 // gain: 페이드와 곡선이 정한 지금 크기
let started = 0
const slots = new Map() // item id -> element
function slot(item) {
  const key = item.id + '|' + item.src; let e = slots.get(key); if (e) return e
  if (kind(item.src) === 'image') e = el('img', { src: url('media', item.src), alt: '' })
  else { e = el('video', { src: url('media', item.src), muted: true, playsInline: true, preload: 'auto' }); e.gain = 1; e.volume = loud(); e.currentTime = ((item.in || 0) + .25) / F() }
  e.onerror = () => say(`${label(item)} 파일을 열 수 없습니다`, true)
  slots.set(key, e); $('layers').append(e); return e
}
const lengths = new Map() // 원본 길이(초)
const sourceEnd = i => { const s = lengths.get(S.current + i.src); return s == null ? i.out : Math.floor(s * F() + .01) } // 원본이 끝나는 프레임
function learn() { for (const i of items()) if (i.src && kind(i.src) !== 'image' && !lengths.has(S.current + i.src)) { lengths.set(S.current + i.src, null); fetch(url('info', i.src)).then(r => r.json()).then(d => lengths.set(S.current + i.src, d.duration)).catch(() => {}) } }
let audioItem = null
// 미리보기 소리 크기. 렌더링에는 영향이 없다
let volume = Number(localStorage.getItem('volume') ?? 100), muted = false
const loud = () => muted ? 0 : (volume / 100) ** 2 // 귀에 고르게 들리도록
function level() {
  audio.volume = loud() * audio.gain; for (const e of slots.values()) if (e.tagName === 'VIDEO') e.volume = loud() * e.gain
  const v = muted ? 0 : volume; $('volume').value = v; $('volume').style.setProperty('--v', v + '%'); $('mute').dataset.level = v === 0 ? 'off' : v < 50 ? 'low' : 'high'; $('mute').setAttribute('aria-label', v ? '소리 끄기' : '소리 켜기')
}
function setVolume(v) { volume = v; muted = false; localStorage.setItem('volume', v); level() }
$('volume').oninput = e => setVolume(Number(e.target.value))
$('mute').onclick = () => { if (!muted && volume === 0) volume = 60; else muted = !muted; level() }
function sound(force) {
  const t = track('audio'), i = t && !t.hidden ? at(t, frameNow()) : null
  if (i !== audioItem || force) {
    if (i && audio.dataset.src !== S.current + i.src) { audio.src = url('media', i.src); audio.dataset.src = S.current + i.src }
    if (i) { const t = ((i.in || 0) + S.time - i.start) / F(); if (force || audio.paused || Math.abs(audio.currentTime - t) > .08) audio.currentTime = t } // 나눈 클립이 그대로 이어지면 끊지 않고 계속 재생한다
    audioItem = i
  }
  if (i) { audio.gain = levelAt(i, 'volume', S.time - i.start); audio.volume = loud() * audio.gain }
  if (S.playing && i && audio.paused) audio.play().catch(() => {})
  if ((!S.playing || !i) && !audio.paused) audio.pause()
}
const place = (i, f) => ((i.in || 0) + (f - i.start) * speed(i) + .25) / F() // 타임라인 f에서 보일 원본의 때(초). 4분의 1프레임 안쪽을 가리켜야 앞 장면이 안 나온다
const plans = new WeakMap(), plan = () => { if (!plans.has(S.project)) plans.set(S.project, shownCuts(S.project)); return plans.get(S.project) }
function show() {
  if (!S.project) return
  const now = shownAt(S.project, frameNow()), keep = new Set()
  $('empty').textContent = now && !now.src ? label(now) : items().length ? '' : `${S.project.width}×${S.project.height}`
  if (now?.src) {
    const e = slot(now); keep.add(e); e.style.opacity = levelAt(now, 'light', frameNow() - now.start, 1) // 뒤가 검정이라 투명해지는 만큼 어두워진다
    if (e.tagName === 'VIDEO') {
      const r = speed(now), want = place(now, S.time)
      e.playbackRate = clamp(r, .0625, 16); e.muted = !!now.mute; e.gain = levelAt(now, 'volume', S.time - now.start); e.volume = loud() * e.gain
      if (Math.abs(e.currentTime - want) > (S.playing ? .18 * Math.max(1, r) : .1 / F()) && !e.seeking) e.currentTime = want
      if (S.playing && e.paused) e.play().catch(() => {}); if (!S.playing && !e.paused) e.pause()
    }
    const ready = e.tagName === 'IMG' ? e.complete : e.readyState >= 2
    if (ready) { $('frame').style.backgroundImage = ''; for (const o of $('layers').children) o.classList.toggle('on', o === e) } // 준비될 때까지는 앞 그림을 둔다
  } else for (const o of $('layers').children) o.classList.remove('on')
  for (const { item, from } of plan().filter(c => c.item.src && c.from > S.time).slice(0, 2)) { // 다음에 보일 것은 그 자리에 미리 세워 둔다
    const e = slot(item); if (keep.has(e)) continue; keep.add(e); if (e.tagName !== 'VIDEO' || e.classList.contains('on')) continue
    if (!e.paused) e.pause(); if (e.readyState && !e.seeking && Math.abs(e.currentTime - place(item, from)) > .1 / F()) e.currentTime = place(item, from)
  }
  for (const [k, e] of slots) if (!keep.has(e) && !e.classList.contains('on')) { if (e.tagName === 'VIDEO') { e.onerror = null; e.pause(); e.removeAttribute('src'); e.load() } e.remove(); slots.delete(k) }
  const words = S.project.tracks.filter(t => t.type === 'text' && !t.hidden).map(t => at(t, frameNow())).filter(Boolean), sig = JSON.stringify([words, S.project.styles, S.project.width])
  if ($('texts').dataset.sig !== sig) {
    $('texts').dataset.sig = sig
    $('texts').replaceChildren(...words.map(w => textNode(w, S.project)))
  }
  words.forEach((w, n) => { if (w.light) $('texts').children[n].style.opacity = textLook(w, S.project).opacity * levelAt(w, 'light', frameNow() - w.start, 1) }) // 자막 페이드
}
function needle() { const s = $('scroll'), x = S.time * S.scale - s.scrollLeft; $('head').style.left = s.offsetLeft + x + 'px'; $('head').hidden = x < -1 || x > s.clientWidth + 1 }
function head(follow) {
  needle(); showUnits()
  const s = $('scroll'), x = S.time * S.scale
  if (follow && (x < s.scrollLeft || x > s.scrollLeft + s.clientWidth - 40)) { s.scrollLeft = x - 60; needle() }
}
const mark = () => started = performance.now() - S.time / F() * 1000
function tick() {
  if (!S.playing) return
  if (audioItem && !audio.paused && audio.readyState >= 3) { S.time = audioItem.start + audio.currentTime * F() - (audioItem.in || 0); mark() }
  else if (audioItem) mark() // 음악이 준비되길 기다린다
  else S.time = (performance.now() - started) / 1000 * F()
  if (S.time >= length()) { S.time = length(); setPlaying(false); return }
  sound(); show(); head(true); requestAnimationFrame(tick)
}
function setPlaying(on) {
  if (on && S.time >= length() - 1) S.time = 0; if (!on) S.time = frameNow() // 멈추면 보이던 프레임에 딱 선다
  S.playing = on; $('head').classList.remove('glide'); $('play').classList.toggle('on', on); $('play').setAttribute('aria-label', on ? '멈춤' : '재생')
  mark(); sound(true); show(); head(on); if (on) requestAnimationFrame(tick); else tellView()
}
function seek(t) { if (!S.playing && !S.dragging) glide(); S.time = clamp(Math.round(t), 0, length()); mark(); sound(true); show(); head(!S.dragging); if (!S.playing) tellView() }
let viewTimer // 클로드가 "지금 여기"를 알 수 있게 보고 있는 위치를 남긴다
function tellView() { clearTimeout(viewTimer); viewTimer = setTimeout(() => api('view/' + encodeURIComponent(S.current), { method: 'PUT', data: { frame: frameNow(), timecode: code(frameNow()).join(''), position: barBeat(frameNow()), cut: shownAt(S.project, frameNow())?.id ?? null, selected: find(S.selected) ? S.selected : null, doc: S.doc } }).catch(() => {}), 250) }
function playOnly(i) { // 이 클립만 재생하고 끝에서 멈춘다
  if (S.playing) setPlaying(false); seek(i.start); setPlaying(true)
  const stop = () => { if (!S.playing) return; if (frameNow() >= i.end) { setPlaying(false); seek(i.end - 1) } else requestAnimationFrame(stop) }; stop()
}
function clearPlayer() { clearTimeout(viewTimer); S.time = 0; audioItem = null; audio.pause(); slots.forEach(e => e.remove()); slots.clear() }
$('play').onclick = () => S.project && setPlaying(!S.playing)
// 전체 화면. 버튼이나 미리보기 두 번 누르기로 켜고, 두 번 누르기나 Esc로 돌아온다. 브라우저가 전체 화면을 막아 둔 곳에서는 창을 가득 채운다
const fit = $('fit'), isFull = () => fit.classList.contains('full'), full = on => { fit.classList.toggle('full', on); wake() }
let idle; function wake() { clearTimeout(idle); fit.classList.remove('idle'); if (isFull()) idle = setTimeout(() => fit.classList.add('idle'), 2000) } // 가만히 두면 마우스 화살표를 숨긴다
async function toggleFull() {
  if (document.fullscreenElement === fit) return document.exitFullscreen()
  if (isFull()) return full(false)
  if (!S.project) return
  $('full').blur(); full(true) // 버튼에 초점이 남으면 스페이스가 재생 대신 버튼을 누른다
  await fit.requestFullscreen?.().catch(() => {})
}
$('full').onclick = fit.ondblclick = toggleFull; fit.onpointermove = wake
document.addEventListener('fullscreenchange', () => { const on = document.fullscreenElement === fit; if (on !== isFull()) full(on) })
addEventListener('keydown', e => { if (e.key === 'Escape' && isFull() && !document.fullscreenElement && !document.querySelector('dialog[open]')) full(false) })
level()

export { sourceEnd, learn, show, needle, head, setPlaying, seek, tellView, clearPlayer, setVolume, playOnly, toggleFull }
