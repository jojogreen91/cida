// 소스 목록: 올리기, 보기, 타임라인에 끌어다 놓기
import { two, kind } from './shared.js'
import { S, url, $, el, calm, GLIDE, say, api } from './core.js'
import { frameNow, snap } from './model.js'
import { request, act } from './edit.js'
import { setPlaying } from './player.js'
import { waveIcon, magnet, edges, laneAt } from './timeline.js'

const sourceLengths = new Map()
const sourceLength = src => { const key = S.current + src; if (!sourceLengths.has(key)) sourceLengths.set(key, fetch(url('info', src)).then(r => r.json()).then(d => d.duration).catch(() => null)); return sourceLengths.get(key) }
async function media() {
  const list = (await request('list_sources', { project: S.current })).sources.map(x => x.src), had = new Set([...$('media').children].map(x => x.title)), was = $('media').dataset.of === S.current; $('media').dataset.of = S.current
  $('media').replaceChildren(...list.map(src => { const li = el('li', { draggable: true, title: src.slice(8) }, kind(src) === 'audio' ? el('canvas') : el('img', { src: url('thumb', src, '&t=0.5'), alt: '' }), el('span', { textContent: src.slice(8) })); li.tabIndex = 0; li.onclick = () => look(src); li.onkeydown = e => { if (e.key === 'Enter') look(src) }; li.ondragstart = e => e.dataTransfer.setData('text/cida', src); if (was && !had.has(li.title) && !calm.matches) li.animate([{ opacity: 0, transform: 'translateY(-10px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: GLIDE }); return li }))
  for (const li of $('media').children) if (kind(li.title) !== 'image') sourceLength('sources/' + li.title).then(d => { if (d && !li.querySelector('em')) li.append(el('em', { textContent: d < 60 ? d.toFixed(1) + '초' : `${Math.floor(d / 60)}:${two(Math.floor(d % 60))}` })) })
  $('media').querySelectorAll('canvas').forEach(c => waveIcon(c, 'sources/' + c.parentElement.title))
}
function look(src) { // 올린 파일이나 후보를 타임라인에 안 넣고 바로 보기
  if (S.playing) setPlaying(false); const k = kind(src)
  $('lookbox').replaceChildren(k === 'image' ? el('img', { src: url('media', src), alt: src }) : el(k, { src: url('media', src), controls: true, autoplay: true, onerror: () => $('lookname').textContent = '여기서는 재생할 수 없는 형식입니다. Finder에서 열어 주세요' }))
  $('lookname').textContent = src.split('/').pop(); $('look').showModal()
}
$('look').onclose = () => { $('lookbox').querySelector('video, audio')?.pause(); setTimeout(() => { if (!$('look').open) $('lookbox').replaceChildren() }, 300) }
$('lookclose').onclick = () => $('look').close()
async function upload(files) { if (!S.current) return say('먼저 새 프로젝트를 만들어 주세요', true); for (const f of files) { say(`${f.name} 올리는 중`); try { await api(`upload/${encodeURIComponent(S.current)}?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f }); say(`${f.name} 올렸습니다`) } catch (e) { say(`${f.name}: ${e.message}`, true) } } media() }
$('files').onchange = e => { upload([...e.target.files]); e.target.value = '' }
addEventListener('dragenter', e => e.preventDefault())
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.toggle('dropping', e.dataTransfer.types.includes('Files')) })
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dropping') })
addEventListener('drop', e => {
  e.preventDefault(); document.body.classList.remove('dropping'); if (e.dataTransfer.files.length) return upload([...e.dataTransfer.files])
  const src = e.dataTransfer.getData('text/cida'); if (!src || !e.target.closest('#timeline')) return
  const t = laneAt(e.clientY, kind(src) === 'audio' ? 'audio' : 'video'), raw = Math.max(0, e.clientX - $('scroll').getBoundingClientRect().left + $('scroll').scrollLeft) / S.scale
  const on = t.items.find(i => i.start <= raw && raw < i.end)
  if (on && t.type === 'video') return act('replace_clip', { clip: on.id, src })
  if (on) return say('이미 소리가 있는 자리입니다', true)
  act('add_clip', { src, track: t.id, at: magnet(raw, [...edges(null), frameNow()]) ?? snap(raw) })
})

export { media, look }
