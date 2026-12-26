// 렌더링 창: 설정(set) → 렌더링하는 중(run) → 완료(done). 못 만들었으면 fail. 큰 영상은 늘 왼쪽 같은 자리에 있다
// 속으로 하는 검사는 보여 주지 않는다(AI는 get_render로 본다). 고른 형식과 크기는 이번에 만드는 파일에만 쓴다
import { FORMATS, renderSizes, shownAt, speed, rateOf, kind, clamp, levelAt } from './shared.js'
import { S, $, calm, say, el, api, url } from './core.js'
import { request } from './edit.js'
import { frameNow } from './model.js'
import { setPlaying } from './player.js'

const out = $('out'), at = name => out.dataset.at = name
const left = st => { const sec = (Date.now() - Date.parse(st.started)) / 1000, more = sec / st.percent * (100 - st.percent); return st.percent < 10 || sec < 3 ? '남은 시간 계산 중' : more < 60 ? `${Math.max(1, Math.ceil(more))}초 남음` : `${Math.ceil(more / 60)}분 남음` }
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, long = s => clock(Math.round(s))
const weight = b => b >= 1e9 ? `${(b / 1e9).toFixed(1)}GB` : b >= 1e7 ? `${Math.round(b / 1e6)}MB` : `${Math.max(.1, b / 1e6).toFixed(1)}MB`
const facts = (box, list) => box.replaceChildren(...list.map(([k, v, title]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v, title: title || '' }))))
const place = file => `${S.project.name} / ${file}`

// ---- 왼쪽 그림: 미리보기와 같은 장면(영상과 자막) ----
let drawn = ''
async function still(frame) {
  const p = S.project, i = shownAt(p, frame), t = i?.src && kind(i.src) !== 'image' ? ((i.in || 0) + (frame - i.start) * speed(i)) / rateOf(p.fps) : 0, at = t => url('thumb', i.src, `&t=${Math.max(0, t).toFixed(3)}&h=720`), src = i?.src ? at(t) : ''
  const texts = p.tracks.filter(t => t.type === 'text' && !t.hidden).flatMap(t => t.items).filter(i => i.start <= frame && frame < i.end), key = src + JSON.stringify(texts.map(i => i.light ? [i, frame] : i)); if (drawn === key) return; drawn = key
  const pic = el('div', { className: 'shot' }); if (src) { // 원본이 끝나는 자리라 장면이 없으면 조금 앞을 본다
    const img = el('img', { src, alt: '' }); await img.decode().catch(() => { img.src = at(t - .25); return img.decode() }).then(() => pic.append(img), () => {}) }
  if (drawn !== key) return // 기다리는 동안 다른 장면으로 바뀌었다
  pic.append(el('div', { className: 'texts' }, ...texts.map(i => { const e = window.textNode(i, p); if (i.light) e.style.opacity = window.textLook(i, p).opacity * levelAt(i, 'light', frame - i.start, 1); return e }))); const old = [...$('outpic').children]; $('outpic').append(pic)
  if (old.length && !calm.matches) await pic.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 }).finished.catch(() => {}); old.forEach(e => e.remove())
}
function clear() { drawn = ''; $('outpic').querySelector('video')?.pause(); $('outpic').replaceChildren() }

// ---- 설정 ----
let turn = 0
async function setup(note = '', like) { // like: 지난번에 만든 것과 같은 크기로 시작한다
  const p = S.project, sizes = renderSizes(p), mine = sizes.find(x => like && x[2] === like.width && x[3] === like.height) || sizes.find(x => x[2] === p.width && x[3] === p.height)
  const format = [S.rendering.settings?.format, p.format, 'h264'].find(f => FORMATS[f]) // 지난번에 고른 형식
  $('outformats').replaceChildren(...Object.entries(FORMATS).map(([k, [name, use]]) => el('label', {}, el('input', { type: 'radio', name: 'outformat', value: k, checked: k === format }), el('b', { textContent: name }), el('span', { textContent: use }))))
  $('outsizes').replaceChildren(...sizes.map(x => el('label', {}, el('input', { type: 'radio', name: 'outsize', value: x[0] ?? '', checked: x === mine }), el('span', { textContent: x[1] }))))
  if ($('outpic').querySelector('video')) clear()
  $('outsay').textContent = note; at('set'); still(clamp(frameNow(), 0, Math.max(0, ...p.tracks.flatMap(t => t.items).map(i => i.end - 1)))); await plan()
}
const chosen = () => { const quality = Number(out.querySelector('[name=outsize]:checked')?.value) || undefined; return { format: out.querySelector('[name=outformat]:checked')?.value, quality } }
async function plan() {
  const n = ++turn, r = await request('plan_render', { project: S.current, ...chosen() }).catch(e => ({ blocked: e.message })); if (n !== turn) return
  $('outgo').disabled = !!r.blocked; $('outplan').textContent = r.blocked || r.fills.join('\n'); $('outplan').classList.toggle('stop', !!r.blocked)
  if (r.settings) facts($('outfacts'), [['화면', `${r.settings.width}×${r.settings.height}`], ['초당 프레임', `${r.settings.fps}장`], ['길이', long(r.seconds)], ['예상 용량', r.upto ? `보통 ${weight(r.bytes)} 이하` : `약 ${weight(r.bytes)}`], ['저장 위치', place('renders'), r.place]])
}
$('outformats').onchange = $('outsizes').onchange = plan

// ---- 진행과 결과 ----
function paint(st) {
  const set = st.settings || S.project
  const spec = [['형식', FORMATS[set.format]?.[0] || ''], ['화면', `${set.width}×${set.height}`], ['초당 프레임', `${set.fps}장`]]
  if (st.state === 'running') {
    if (out.dataset.at !== 'run' && $('outpic').querySelector('video')) clear()
    const p = st.percent || 0, end = Math.max(1, ...S.project.tracks.flatMap(t => t.items).map(i => i.end)), n = Math.round(S.project.fps)
    $('outnum').firstChild.textContent = p; $('outbar').firstChild.style.width = p + '%'; $('outbar').setAttribute('aria-valuenow', p); $('outleft').textContent = left(st); facts($('outrun'), spec)
    at('run'); still(clamp(Math.floor(end * p / 80 / n) * n, 0, end - 1)) // 지금 만드는 장면을 1초 간격으로. 장면은 80%까지 만들고 그 뒤는 확인이다
  } else if (st.state === 'done') {
    $('outdesc').textContent = FORMATS[set.format]?.[2] || ''; facts($('outdone'), [...spec, ['길이', long(st.seconds)], ['용량', weight(st.bytes)], ['저장 위치', place('renders'), st.file.split('/').pop()]]); $('outnote').textContent = (st.warnings || []).join('\n'); at('done'); watch(st)
  } else if (st.state === 'failed') { $('outerror').textContent = st.error || st.step; at('fail') }
  else setup(st.state === 'cancelled' ? '렌더링을 취소했습니다.' : '', st.settings)
}
async function checkRender() {
  if (!S.current) return; const was = S.rendering.state, st = S.rendering = await request('get_render', { project: S.current }).catch(() => ({})), on = st.state === 'running'
  $('render').style.setProperty('--p', on ? st.percent + '%' : '0%'); $('render').classList.toggle('busy', on); if (was === 'running' && st.state === 'done' && !calm.matches) $('render').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 460, easing: 'ease-out' })
  if (on) $('render').querySelector('span').textContent = st.percent; $('render').title = on ? `렌더링 ${st.percent}%` : '렌더링'; $('render').setAttribute('aria-label', $('render').title)
  if (was === 'running' && !on && !out.open) say(st.state === 'done' ? '렌더링이 끝났습니다' : st.state === 'cancelled' ? '렌더링을 취소했습니다' : `렌더링하지 못했습니다: ${st.error || st.step}`, st.state === 'failed')
  if (out.open && (on || out.dataset.at === 'run')) paint(st) // 설정을 고르는 중에는 지난 결과로 바꾸지 않는다
}
$('render').onclick = async () => { // 편집이 그대로면 만들어 둔 것을, 아니면 설정을 먼저 보여 준다
  if (S.playing) setPlaying(false); await S.saving; await checkRender(); const st = S.rendering; clear()
  out.style.setProperty('--ar', S.project.width / S.project.height)
  if (st.state === 'running' || (st.state === 'done' && st.fresh)) paint(st); else setup()
  out.showModal(); out.focus() // 닫기 단추에 테두리가 켜진 채로 열리지 않게
}
$('outgo').onclick = async () => {
  const pick = chosen(); $('outgo').disabled = true
  try { await S.saving; S.rendering = { ...await request('start_render', { project: S.current, ...pick }), state: 'running', percent: 0, started: new Date().toISOString() }; paint(S.rendering); checkRender() } catch (e) { $('outplan').textContent = e.message; $('outplan').classList.add('stop'); $('outgo').disabled = false }
}
$('outagain').onclick = $('outback').onclick = () => setup('', S.rendering.settings)
$('outclose').onclick = () => out.close()
out.onclose = () => { $('outpic').querySelector('video')?.pause(); turn++ }
$('outcancel').onclick = () => request('cancel_render', { project: S.current }).catch(() => {})
$('outfinder').onclick = () => api('reveal/' + encodeURIComponent(S.current), { method: 'POST' }).catch(e => { $('outnote').textContent = e.message })

// ---- 결과 재생. 브라우저가 못 여는 형식은 렌더러가 따로 만든 가벼운 영상(view)으로 보여 준다 ----
let film
function watch(st) {
  const light = st.settings?.format === 'prores' && st.view
  const use = file => {
    film = el('video', { src: url('media', file), playsInline: true, preload: 'auto' }); const v = film; drawn = ''
    v.onloadeddata = () => { if (v !== film) return; [...$('outpic').children].forEach(e => e !== v && e.remove()); tick() }
    v.onerror = () => { if (v !== film) return; v.remove(); if (file === st.file && st.view) return use(st.view); $('outnote').textContent = '여기서는 재생할 수 없습니다. Finder에서 열어 주세요'; $('outctl').inert = true }
    v.onplay = v.onpause = () => { $('outplay').classList.toggle('on', !v.paused); $('outplay').setAttribute('aria-label', v.paused ? '재생' : '멈춤'); tick() }
    v.onseeked = tick; v.onclick = play; v.volume = 1; $('outpic').append(v)
  }
  $('outctl').inert = false; $('outseek').max = st.seconds; $('outseek').value = 0; $('outsound').classList.remove('off'); $('outplay').classList.remove('on'); show(0); use(light ? st.view : st.file)
}
function show(s) { const end = Number($('outseek').max); $('outseek').style.setProperty('--v', (end ? s / end * 100 : 0) + '%'); $('outtime').firstChild.textContent = clock(Math.min(s + .02, end)); $('outtime').lastChild.textContent = ' / ' + long(end) }
let next
function tick() { if (!film) return; $('outseek').value = film.currentTime; show(film.currentTime); cancelAnimationFrame(next); if (!film.paused) next = requestAnimationFrame(tick) }
const play = () => film && (film.paused ? film.play().catch(() => {}) : film.pause())
$('outplay').onclick = play
$('outseek').oninput = () => { const t = Number($('outseek').value); if (film) film.currentTime = Math.min(t, (film.duration || t) - .001); show(t) }
$('outsound').onclick = () => { film.muted = !film.muted; $('outsound').classList.toggle('off', film.muted); $('outsound').setAttribute('aria-label', film.muted ? '소리 켜기' : '소리 끄기') }
$('outfull').onclick = () => film.requestFullscreen().catch(() => { $('outnote').textContent = '여기서는 전체 화면을 쓸 수 없습니다' })
document.addEventListener('fullscreenchange', () => { if (film) film.controls = document.fullscreenElement === film })
out.addEventListener('keydown', e => { if (e.code === 'Space' && out.dataset.at === 'done' && e.target.tagName !== 'BUTTON') { e.preventDefault(); play() } })

export { checkRender }
