// 렌더링 창: 누르면 바로 만들고, 진행과 결과만 보여 준다. 속으로 하는 검사는 보여 주지 않는다(AI는 get_render로 본다)
import { FORMATS } from './shared.js'
import { S, $, calm, say, el, api, url } from './core.js'
import { request } from './edit.js'
import { look } from './sources.js'

const left = st => { const sec = (Date.now() - Date.parse(st.started)) / 1000, more = sec / st.percent * (100 - st.percent); return st.percent < 10 || sec < 3 ? '' : more < 60 ? `${Math.max(1, Math.ceil(more))}초 남음` : `${Math.ceil(more / 60)}분 남음` }
const long = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`, type = f => (FORMATS[f] || FORMATS.h264).split(',')[0]
function paint(st) {
  const on = st.state === 'running', done = st.state === 'done', p = st.percent || 0, set = done && st.settings || S.project
  $('outtitle').textContent = on ? '렌더링하는 중' : done ? '렌더링 완료' : st.state === 'cancelled' ? '렌더링을 취소했습니다' : '렌더링하지 못했습니다'
  $('outrun').hidden = !on; $('outnum').firstChild.textContent = p; $('outbar').firstChild.style.width = p + '%'; $('outbar').setAttribute('aria-valuenow', p); $('outstep').firstChild.textContent = st.step || ''; $('outstep').lastChild.textContent = on ? left(st) : ''
  $('outpic').hidden = !done; if (done && $('outpic').dataset.file !== st.file) { $('outpic').dataset.file = st.file; $('outpic').style.aspectRatio = `${set.width} / ${set.height}`; $('outpic').replaceChildren(el('video', { src: url('media', st.file) + `#t=${(st.seconds / 3).toFixed(2)}`, muted: true, preload: 'auto', playsInline: true, onerror: () => $('outpic').hidden = true })) }
  $('outspec').replaceChildren(...[`${set.width}×${set.height}`, `초당 ${set.fps}장`, type(set.format), ...(done ? [long(st.seconds), `${(st.bytes / 1e6).toFixed(1)}MB`] : [])].map(t => el('span', { textContent: t }))); $('outspec').hidden = !on && !done
  $('outnote').textContent = on ? '' : done ? (st.warnings || []).join('\n') : st.state === 'failed' ? st.error : ''
  $('outcancel').hidden = !on; $('outgo').hidden = on; $('outplay').hidden = $('outfinder').hidden = !done
}
async function checkRender() {
  if (!S.current) return; const was = S.rendering.state, st = S.rendering = await request('get_render', { project: S.current }).catch(() => ({})), on = st.state === 'running'
  $('render').style.setProperty('--p', on ? st.percent + '%' : '0%'); $('render').classList.toggle('busy', on); if (was === 'running' && st.state === 'done' && !calm.matches) $('render').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 460, easing: 'ease-out' })
  if (on) $('render').querySelector('span').textContent = st.percent; $('render').title = on ? `렌더링 ${st.percent}%` : '렌더링'; $('render').setAttribute('aria-label', $('render').title)
  if (was === 'running' && !on && !$('out').open) say(st.state === 'done' ? '렌더링이 끝났습니다' : st.state === 'cancelled' ? '렌더링을 취소했습니다' : `렌더링하지 못했습니다: ${st.error || st.step}`, st.state === 'failed')
  if ($('out').open) paint(st)
}
async function go() { // 지난 결과가 잠깐 보이지 않게 먼저 0%로 그린다
  S.rendering = { state: 'running', percent: 0, step: '준비하는 중', started: new Date().toISOString() }; paint(S.rendering)
  try { await S.saving; await request('start_render', { project: S.current }); checkRender() } catch (e) { paint({ state: 'failed', error: e.message }) }
}
$('render').onclick = async () => { // 편집이 그대로면 만들어 둔 것을 보여 주고, 아니면 바로 만든다
  await S.saving; await checkRender(); const st = S.rendering, ready = st.state === 'running' || (st.state === 'done' && st.fresh)
  if (ready) paint(st); $('out').showModal(); if (!ready) go()
}
$('outgo').onclick = go
$('outclose').onclick = () => $('out').close()
$('outcancel').onclick = () => request('cancel_render', { project: S.current }).catch(() => {})
$('outfinder').onclick = () => api('reveal/' + encodeURIComponent(S.current), { method: 'POST' }).catch(e => say(e.message, true))
$('outplay').onclick = $('outpic').onclick = () => { $('out').close(); look(S.rendering.file) }

export { checkRender }
