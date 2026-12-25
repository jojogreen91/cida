// 문서 창: 프로젝트의 글과 자료를 골라서 읽는다. 보기만 한다. 쓰고 고치는 것은 AI가 write_doc, edit_doc으로 한다
import { docKind } from './shared.js'
import { S, $, el, say, calm } from './core.js'
import { request } from './edit.js'
import { setPlaying, tellView } from './player.js'
import { markdown } from './markdown.js'

let list = [], shown = null, turn = 0
const last = new Map() // 프로젝트마다 마지막으로 읽던 문서
const name = doc => doc.split('/').pop().replace(/\.(md|txt)$/i, ''), at = (doc, extra = '') => `/doc/${encodeURIComponent(S.current)}?src=${encodeURIComponent(doc)}${extra}`
const stamp = doc => '&v=' + Date.parse(list.find(d => d.doc === doc)?.changed || 0)
const same = (a, b) => a?.normalize('NFC') === b?.normalize('NFC')

function near(from, to) { // 문서 안의 상대 주소 -> 문서 자리. 바깥 주소면 null
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(to)) return null
  let path = to.replace(/[?#].*$/, ''); try { path = decodeURIComponent(path) } catch {}
  const out = path.startsWith('/') ? [] : from.split('/').slice(0, -1); for (const x of path.split('/')) if (x === '..') out.pop(); else if (x && x !== '.') out.push(x)
  const want = out.join('/'), bare = want.replace(/^docs\//, ''); return list.find(d => [want, bare, want + '.md'].some(w => same(d.doc, w)))?.doc ?? null
}
const helpers = from => ({
  link(to, a) {
    if (/^(https?|mailto):/i.test(to)) return Object.assign(a, { href: to, target: '_blank', rel: 'noopener noreferrer', title: to })
    const doc = near(from, to); if (!doc) return el('span', {}, ...a.childNodes); return Object.assign(a, { href: '#', onclick: e => { e.preventDefault(); show(doc) } })
  },
  image(src, alt) {
    const doc = near(from, src); if (doc && docKind(doc) === 'image') return el('img', { src: at(doc, stamp(doc)), alt, title: alt })
    if (/^https?:/i.test(src)) return this.link(src, el('a', { textContent: alt || src })) // 바깥 그림은 저절로 불러오지 않는다
    return el('span', { className: 'lost', textContent: `그림을 찾을 수 없습니다: ${alt || src}` })
  },
})
function body(r) {
  if (r.kind === 'text') return /\.txt$/i.test(r.doc) ? [el('pre', { className: 'plain', textContent: r.text })] : markdown(r.text, helpers(r.doc))
  const src = at(r.doc, stamp(r.doc)), title = name(r.doc)
  return [r.kind === 'image' ? el('img', { src, alt: title }) : r.kind === 'pdf' ? el('iframe', { src: src + '#toolbar=0&view=FitH', title }) : el(r.kind, { src, controls: true })]
}
function paint() {
  const groups = Map.groupBy(list, d => d.folder)
  $('doclist').replaceChildren(...[...groups].map(([folder, docs]) => el('section', {}, folder ? el('h3', { textContent: folder }) : '', ...docs.map(d => {
    const b = el('button', { title: d.doc, onclick: () => show(d.doc) }, d.kind === 'image' ? el('img', { src: at(d.doc, stamp(d.doc) + '&small=1'), alt: '' }) : '', el('span', { textContent: name(d.doc) })); b.dataset.doc = d.doc; return b
  }))))
  $('docs').classList.toggle('none', !list.length); pick()
}
function pick() { for (const b of $('doclist').querySelectorAll('button')) { const on = b.dataset.doc === shown?.doc; b.ariaCurrent = on ? 'page' : null; if (on) b.scrollIntoView({ block: 'nearest' }) } }
async function show(doc, keep = false) { // keep: 읽던 자리를 지킨다
  const n = ++turn, r = await request('read_doc', { project: S.current, doc }).catch(e => ({ doc, kind: 'text', text: e.message })); if (n !== turn || !$('docs').open) return
  const box = $('doc'), top = keep ? box.scrollTop : 0; shown = r; last.set(S.current, r.doc); S.doc = r.doc; tellView()
  box.dataset.kind = r.kind; box.replaceChildren(...body(r)); box.scrollTop = top; if (top) for (const i of box.querySelectorAll('img')) i.addEventListener('load', () => { if (n === turn) box.scrollTop = top }, { once: true })
  pick(); if (!keep && !calm.matches) box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' })
}
async function refresh(want) {
  const id = S.current, r = await request('list_docs', { project: id }); if (id !== S.current) return; const before = shown && list.find(d => d.doc === shown.doc); list = r.docs; paint()
  if (!list.length) { turn++; shown = S.doc = null; return $('doc').replaceChildren() }
  const has = d => list.find(x => same(x.doc, d)), next = has(want) || has(shown?.doc) || has(last.get(id)) || list[0]
  const stay = shown?.doc === next.doc; if (stay && !want && before?.changed === next.changed && !shown.text?.includes('](')) return // 그대로면 다시 그리지 않는다. 그림이나 링크가 있으면 그쪽이 바뀌었을 수 있다
  await show(next.doc, stay)
}
async function openDocs(doc) {
  if (!S.current) return; if (S.playing) setPlaying(false); if (!$('docs').open) { for (const d of document.querySelectorAll('dialog[open]')) d.close(); shown = null; $('docs').showModal(); $('docs').focus() }
  await refresh(doc).catch(e => say(e.message, true))
}
function docsChanged() { if ($('docs').open) refresh().catch(() => {}); else say('문서가 바뀌었습니다') }
$('opendocs').onclick = () => openDocs()
$('docsclose').onclick = () => $('docs').close()
$('docs').onclick = e => { if (e.target === $('docs')) $('docs').close() }
$('docs').onclose = () => { turn++; $('doc').querySelector('video, audio')?.pause(); S.doc = null; if (S.current) tellView() }

export { openDocs, docsChanged }
