// 화면 전체가 같이 쓰는 것: 지금 상태(S), 서버에 부탁하기, 움직임, 알림

// 여러 파일이 같이 쓰고 바꾸는 상태. time, start, end는 전부 정수 프레임이다(재생 중의 time만 소수)
const S = { current: null, project: null, rev: null, time: 0, playing: false, selected: null, scale: 40, ruler: localStorage.getItem('ruler') || 'time', dragging: false, saving: Promise.resolve(), rendering: {}, doc: null }
const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
const round = x => Math.round(x * 1000) / 1000
async function api(path, { method = 'GET', data, raw } = {}) {
  const r = await fetch('/api/' + path, { method, headers: { 'X-Cida': '1' }, body: raw ?? (data && JSON.stringify(data)) })
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j
}
const calm = matchMedia('(prefers-reduced-motion: reduce)'), GLIDE = 'cubic-bezier(.22,1,.36,1)'
async function morph(update) { // 화면이 바뀔 때 같은 것(그림, 로고)이 이어지게
  if (calm.matches || document.hidden || !document.startViewTransition) return update()
  const t = document.startViewTransition(update); t.finished.catch(() => {}); t.ready.catch(() => {}); await t.updateCallbackDone; return t.finished.catch(() => {})
}
let sayTimer
function say(text, warn = false) { if (!S.current) return void ($('homesay').textContent = text); $('status').textContent = text; $('status').className = warn ? 'warn' : ''; if (!calm.matches) $('status').animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: GLIDE }); clearTimeout(sayTimer); sayTimer = setTimeout(() => $('status').textContent = '', 6000) }
const url = (kind, src, extra = '') => `/${kind}/${encodeURIComponent(S.current)}?src=${encodeURIComponent(src)}${extra}`

export { $, el, round, api, calm, GLIDE, morph, say, url, S }
