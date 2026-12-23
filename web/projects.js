// 첫 화면과 프로젝트 설정
import { FPS, FORMATS, RATIOS, QUALITIES, sizeOf, label, METERS } from './shared.js'
import { S, say, $, morph, el, api } from './core.js'
import { load, request, act } from './edit.js'
import { setPlaying, clearPlayer, show } from './player.js'
import { setScale } from './timeline.js'
import { setRuler } from './units.js'
import { media } from './sources.js'
import { checkRender } from './render.js'

async function leave() { if (S.playing) setPlaying(false); await S.saving; S.selected = null; S.rendering = {}; clearPlayer() }
async function open(id, pic) {
  await leave(); S.current = id; let p
  try { await load(true); await request('open_project', { project: id }); p = (await request('list_projects')).projects.find(p => p.id === id) } catch (e) { await home(); return say(e.message, true) }
  if (pic) { pic.style.viewTransitionName = 'screen'; $('frame').style.backgroundImage = pic.style.backgroundImage; setTimeout(() => $('frame').style.backgroundImage = '', 1500) } // 첫 장면이 준비될 때까지 이어서 보여 줄 그림
  $('ask').close()
  media(); work()
  await morph(() => {
    if (pic) pic.style.viewTransitionName = ''
    document.body.classList.remove('home', 'intro'); $('homesay').textContent = ''; $('status').textContent = ''; $('title').textContent = p.name; document.title = `${p.name} | CIDA`; history.replaceState(null, '', '#' + id)
    setScale($('zoom').value); show()
  })
  checkRender()
}
let where = {}
async function home() {
  if (S.playing) setPlaying(false); await S.saving; const from = S.current, r = await request('list_projects'); let pic
  await (from ? morph : f => f())(async () => { // 처음 켤 때는 이어질 앞 화면이 없다
    await leave(); S.current = S.project = null; document.body.classList.add('home'); document.title = 'CIDA'; history.replaceState(null, '', location.pathname); paint(r)
    pic = from && document.querySelector(`#projects [data-id="${from}"] .pic`); if (pic) pic.style.viewTransitionName = 'screen'
  })
  if (pic) pic.style.viewTransitionName = ''
}
const ago = t => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return days < 1 ? '오늘 ' + d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : days === 1 ? '어제' : d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }) }
async function list() { paint(await request('list_projects')) }
function paint(r) {
  where = { place: r.place };
  $('projects').replaceChildren(...r.projects.map(p => {
    const pic = el('span', { className: 'pic' }); if (p.cover) pic.style.backgroundImage = `url("/thumb/${p.id}?src=${encodeURIComponent(p.cover.src)}&t=${p.cover.t}&h=360")`
    const li = el('li', {}, el('button', { title: p.place, onclick: () => open(p.id, pic) }, pic, el('b', { textContent: p.name }), el('time', { textContent: ago(p.when) }))); li.dataset.id = p.id; return li
  }))
}
$('gohome').onclick = home
$('openfolder').onclick = async () => { try { const r = await api('open-folder', { method: 'POST' }); if (r.id) await open(r.id) } catch (e) { say(e.message, true) } }
const matchSize = p => { for (const r of RATIOS) for (const [q] of QUALITIES) { const [w, h] = sizeOf(r, q); if (w === p.width && h === p.height) return [r[0], q] } return null }
$('quality').append(...QUALITIES.map(([v, t]) => el('option', { value: v, textContent: t })))
$('fps').append(...Object.keys(FPS).map(Number).sort((a, b) => a - b).map(v => el('option', { value: v, textContent: v })))
$('meter').append(...METERS.map(v => el('option', { value: v, textContent: v })))
const toneMeter = () => $('meter').disabled = !$('bpm').value
$('bpm').oninput = toneMeter
$('format').append(...Object.entries(FORMATS).map(([v, t]) => el('option', { value: v, textContent: t })))
$('ratios').append(...RATIOS.map(([name, a, b]) => { const k = 26 / Math.max(a, b), box = el('i'); box.style.width = a * k + 'px'; box.style.height = b * k + 'px'; return el('label', {}, el('input', { type: 'radio', name: 'ratio', value: name, required: true }), el('span', { className: 'shape' }, box), el('span', { textContent: name })) }))
let editing = false
function chosen() {
  const ratio = document.querySelector('[name=ratio]:checked')?.value, fixed = editing && !matchSize(S.project) && !ratio // 목록에 없는 크기는 그대로 둔다
  if (!ratio && !fixed) return null
  const [width, height] = fixed ? [S.project.width, S.project.height] : sizeOf(RATIOS.find(r => r[0] === ratio), Number($('quality').value))
  return { width, height, fps: Number($('fps').value), format: $('format').value }
}
const showSize = () => { const c = chosen(); $('size').textContent = c ? `${c.width}×${c.height}` : '화면 비율을 골라 주세요' }
const gridIn = () => { const bpm = Number($('bpm').value) || 0; return { bpm, ...(bpm && { meter: $('meter').value }) } }
function ask(edit, focus) {
  editing = edit; const m = edit ? matchSize(S.project) : null
  $('asktitle').textContent = edit ? '프로젝트 설정' : '새 프로젝트'; $('ok').textContent = edit ? '저장' : '만들기'; $('namerow').hidden = $('placerow').hidden = edit; if (!edit) { delete where.dir; $('place').textContent = where.place }; $('name').required = !edit; $('name').value = ''
  document.querySelectorAll('[name=ratio]').forEach(x => { x.checked = x.value === m?.[0]; x.required = !edit || !!m })
  $('quality').value = m?.[1] ?? 1080; $('fps').value = edit ? S.project.fps : 24; $('format').value = edit ? S.project.format || 'h264' : 'h264'
  const g = edit && S.project.grid; $('bpm').value = g?.bpm ?? ''; $('meter').value = g?.meter || '4/4'; toneMeter()
  showSize(); $('ask').showModal(); if (focus) $(focus).focus()
}
$('ask').addEventListener('change', showSize)
$('new').onclick = () => ask(false);
 $('settings').onclick = () => ask(true);
 $('pickplace').onclick = async () => { try { const r = await api('pick-place', { method: 'POST' }); if (r.dir) { where = { ...where, dir: r.dir }; $('place').textContent = r.place } } catch (e) { $('size').textContent = e.message } }
$('cancel').onclick = () => $('ask').close('cancel')
$('ask').querySelector('form').onsubmit = async () => {
  const c = chosen(), name = $('name').value.trim(); if (!c || (!editing && !name)) return
  if (editing) { document.body.classList.add('reshape'); setTimeout(() => { document.body.classList.remove('reshape'); setScale($('zoom').value) }, 520) }
  if (editing) { const had = S.project.grid; await act('set_project', { ...c, ...gridIn() }); if (!had && S.project.grid) setRuler('bar'); return } // 박자를 처음 정하면 바로 마디 눈금으로
  try { await open((await request('create_project', { name, dir: where.dir, ...c, ...gridIn() })).id) } catch (e) { say(e.message, true) }
}
async function work() { $('work').textContent = S.current ? (await api('status/' + encodeURIComponent(S.current)).catch(() => ({}))).text || '' : '' }

export { ask, open, home, list, work }
