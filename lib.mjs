// 서버와 렌더러가 같이 쓰는 것
import fsp from 'node:fs/promises'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { FPS, LEVELS, easeOf, rateOf, label } from './web/shared.js'
export * from './web/shared.js'

export const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.otf': 'font/otf', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.pdf': 'application/pdf' }
export const MEDIA = new Set(Object.keys(MIME).filter(e => e !== '.svg' && /^(video|audio|image)/.test(MIME[e])))
export const isImage = file => /^image/.test(MIME[path.extname(file).toLowerCase()] || '')
export const fail = (status, message, hint) => Object.assign(new Error(message), { status, hint }) // hint: AI에게만 덧붙이는 해결 방법

export function checkSettings({ width, height, fps }) {
  const size = n => Number.isInteger(n) && n % 2 === 0 && n >= 64 && n <= 8192
  if (!size(width) || !size(height)) throw fail(400, '화면 크기를 정해 주세요')
  if (!FPS[fps]) throw fail(400, '초당 장면 수를 정해 주세요')
  return { width, height, fps }
}

// "sources/a.mp4"는 프로젝트 폴더 안, "mv:a/b.mp4"는 project.json의 roots.mv 폴더 안. 그 밖은 못 읽는다.
export async function sourcePath(dir, src, roots) {
  let base = dir, rel = src || ''
  const m = /^([a-z0-9]+):(.+)$/i.exec(rel)
  if (m) { base = (await roots())?.[m[1]]; rel = m[2] }
  if (!base || !MEDIA.has(path.extname(rel).toLowerCase())) throw fail(404, '파일을 찾을 수 없습니다')
  const real = await fsp.realpath(path.resolve(base, rel)).catch(() => { throw fail(404, '파일을 찾을 수 없습니다') })
  if (!real.startsWith(await fsp.realpath(base) + path.sep)) throw fail(403, '허용된 폴더 밖의 파일입니다')
  return real
}

// ---- 시간은 전부 정수 프레임이다. 초는 화면에 보여 주거나 원본 파일에서 꺼낼 때만 계산한다 ----
export function toFrames(project) { // 예전에 초로 저장한 프로젝트를 프레임으로 바꾼다
  if (project.unit === 'frame') return false
  const F = rateOf(project.fps), f = s => Math.round(s * F)
  for (const i of project.tracks.flatMap(t => t.items)) {
    const same = i.out != null && Math.abs((i.out - (i.in || 0)) / (i.end - i.start) - 1) < .01
    i.start = f(i.start); i.end = Math.max(i.start + 1, f(i.end))
    if (i.in != null) i.in = f(i.in)
    if (i.out != null) i.out = same ? (i.in || 0) + i.end - i.start : Math.max((i.in || 0) + 1, f(i.out))
  }
  project.unit = 'frame'; return true
}
export function checkFrames(project) {
  if (project.unit !== 'frame') throw fail(400, '시간 단위가 프레임이 아닙니다')
  const whole = n => Number.isInteger(n) && n >= 0
  for (const i of project.tracks.flatMap(t => t.items)) if (!whole(i.start) || !whole(i.end) || i.end <= i.start || (i.in != null && !whole(i.in)) || (i.out != null && (!whole(i.out) || i.out <= (i.in || 0)))) throw fail(400, `${i.src || i.id}의 시간이 정수 프레임이 아닙니다`)
}

// ---- 자막: 모양은 web/text.js가 정한다. 여기서는 옛 모양을 바꾸고, 저장과 렌더링 전에 값이 맞는지 본다 ----
export function toLooks(project) { // 예전 [글, 크기]와 band, y를 새 구조로
  let changed = false
  for (const i of project.tracks.filter(t => t.type === 'text').flatMap(t => t.items)) {
    if (i.lines?.some(Array.isArray)) { i.lines = i.lines.map(l => Array.isArray(l) ? { text: l[0], size: l[1] } : l); changed = true }
    if ('band' in i || 'y' in i) { i.look = { ...(i.band && { box: true, shadow: null, y: .88 }), ...(i.y != null && { y: i.y }), ...i.look }; delete i.band; delete i.y; changed = true }
  }
  return changed
}
// 자막 설정은 이 표 하나로 정한다: [기능 설명(MCP에도 그대로 나간다), 값 검사]. 기본값은 web/text.js의 TEXT_LOOK
export const fontList = () => JSON.parse(readFileSync(new URL('web/fonts.json', import.meta.url), 'utf8'))
export const { TEXT_LOOK, textLook } = new Function(readFileSync(new URL('web/text.js', import.meta.url), 'utf8') + ';return { TEXT_LOOK, textLook }')()
const color = c => typeof c === 'string' && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(c), num = (a, b) => n => typeof n === 'number' && n >= a && n <= b
const parts = tests => v => v === null || typeof v === 'boolean' || (typeof v === 'object' && Object.entries(v).every(([k, x]) => tests[k]?.(x)))
const LOOK = {
  font: [{ type: 'string', description: '글꼴. list_fonts의 family' }, (v, fonts) => fonts.some(f => f.family === v)],
  fontKo: [{ type: 'string', description: '영어 글꼴을 쓸 때 한글을 그릴 글꼴. list_fonts에서 lang이 ko인 것. 비우면 Pretendard' }, (v, fonts) => v === null || fonts.some(f => f.family === v && f.lang === 'ko')],
  weight: [{ type: 'number', description: '굵기 100~900' }, num(100, 900)],
  size: [{ type: 'number', description: '글자 크기. 프로젝트 화면 너비 기준 픽셀' }, num(1, 4000)],
  color: [{ type: 'string', description: '#rrggbb 또는 #rrggbbaa' }, color],
  spacing: [{ type: 'number', description: '글자 사이. 글자 크기의 배수(em)' }, num(-.5, 5)],
  lineHeight: [{ type: 'number', description: '줄 간격 배수' }, num(.5, 5)],
  opacity: [{ type: 'number', description: '0~1' }, num(0, 1)],
  x: [{ type: 'number', description: '가로 위치. 왼쪽 끝 0, 오른쪽 끝 1' }, num(-1, 2)],
  y: [{ type: 'number', description: '세로 위치(글자 덩어리의 가운데). 맨 위 0, 맨 아래 1' }, num(-1, 2)],
  align: [{ type: 'string', enum: ['left', 'center', 'right'], description: 'x에 글자의 어디를 맞출지' }, v => ['left', 'center', 'right'].includes(v)],
  shadow: [{ type: 'object', description: '그림자 {x, y, blur, color}. 숫자는 em. 끄려면 null' }, parts({ x: num(-5, 5), y: num(-5, 5), blur: num(0, 5), color })],
  stroke: [{ type: 'object', description: '외곽선 {width, color}. width는 em. 끄려면 null' }, parts({ width: num(0, 1), color })],
  box: [{ type: 'object', description: '글자 뒤에 까는 띠 {color, x, y, radius}. 숫자는 em. 끄려면 null' }, parts({ color, x: num(0, 5), y: num(0, 5), radius: num(0, 5) })],
}
export const LOOK_SCHEMA = Object.fromEntries(Object.entries(LOOK).map(([k, [schema]]) => [k, schema]))
export function checkTexts(project) {
  const fonts = fontList()
  const look = (o, where) => { for (const [k, v] of Object.entries(o || {})) { if (k === 'text') continue; if (!LOOK[k]) throw fail(400, `${where}: '${k}'라는 자막 설정은 없습니다. 쓸 수 있는 것: ${Object.keys(LOOK).join(', ')}`); if (!LOOK[k][1](v, fonts)) { const f = (k === 'font' || k === 'fontKo') && fonts.find(f => f.ko === v); throw fail(400, `${where}: ${k} 값이 올바르지 않습니다 (${JSON.stringify(v)}). ${f ? `'${f.family}'라고 적어야 해` : LOOK[k][0].description}`) } } }
  for (const [n, s] of Object.entries(project.styles || {})) look(s, `자막 스타일 '${n}'`)
  for (const i of project.tracks.filter(t => t.type === 'text').flatMap(t => t.items)) {
    const where = `자막 '${(i.lines?.[0]?.text || i.id).slice(0, 12)}'`
    if (!Array.isArray(i.lines) || !i.lines.length || i.lines.some(l => typeof l?.text !== 'string')) throw fail(400, `${where}: 글자가 없습니다`)
    if (i.style != null && !project.styles?.[i.style]) throw fail(400, `${where}: '${i.style}'라는 스타일이 없습니다`)
    look(i.look, where); i.lines.forEach(l => look(l, where))
  }
}

export function checkLevels(project) { // 페이드와 곡선
  for (const t of project.tracks) for (const i of t.items) for (const [k, name] of Object.entries(LEVELS)) {
    const s = i[k], bad = why => fail(400, `${label(i)}의 ${name}: ${why}`); if (s === undefined) continue
    if ((k === 'volume' && t.type === 'text') || (k === 'light' && t.type === 'audio')) throw bad('이 클립에는 쓸 수 없습니다')
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw bad('형식이 올바르지 않습니다')
    for (const x of Object.keys(s)) if (!['in', 'inEase', 'out', 'outEase', 'points'].includes(x)) throw bad(`'${x}'라는 값은 없습니다`)
    for (const x of ['in', 'out']) if (s[x] != null && !(Number.isInteger(s[x]) && s[x] > 0)) throw bad('페이드 길이는 1 이상의 정수 프레임이어야 합니다')
    if (s.points != null && !Array.isArray(s.points)) throw bad('points는 점의 목록이어야 합니다')
    if (s.points?.length > 1000) throw bad('점은 1000개까지 찍을 수 있습니다')
    for (const [n, p] of (s.points || []).entries()) if (!Number.isInteger(p?.at) || (n && p.at <= s.points[n - 1].at) || typeof p.value !== 'number' || !(p.value >= 0 && p.value <= 1)) throw bad('점의 at은 겹치지 않는 정수 프레임, value는 0~1이어야 합니다')
    for (const e of [s.inEase, s.outEase, ...(s.points || []).map(p => p.ease)]) if (e !== undefined && easeOf(e) === undefined) throw bad(`곡선 모양을 읽지 못했습니다: ${JSON.stringify(e)}. linear, smooth, slow, fast, hold 중 하나나 "0.3,0,0.7,1"처럼 0~1의 숫자 네 개로 적어 주세요`)
  }
}

// 같은 트랙에서 겹친 짝. 고치기 전부터 있던 것은 봐준다(그래야 하나씩 고칠 수 있다)
export function overlaps(project) {
  const found = new Map()
  for (const t of project.tracks) { const list = t.items.toSorted((a, b) => a.start - b.start); for (let n = 1; n < list.length; n++) if (list[n].start < list[n - 1].end) found.set([list[n - 1].id, list[n].id].sort().join('|'), [list[n - 1], list[n]]) }
  return found
}
export function checkProject(project, before) { // 저장하는 모든 길이 지나는 검사
  if (!Array.isArray(project?.tracks) || project.tracks.some(t => !Array.isArray(t.items))) throw fail(400, '프로젝트 형식이 올바르지 않습니다')
  checkSettings(project); checkFrames(project); checkTexts(project); checkLevels(project)
  const ids = project.tracks.flatMap(t => t.items).map(i => i.id), twice = ids.find((x, n) => ids.indexOf(x) !== n); if (twice) throw fail(400, `id가 겹칩니다: ${twice}`)
  const old = before ? overlaps(before) : new Map()
  for (const [key, [a, b]] of overlaps(project)) if (!old.has(key)) throw fail(409, `${label(a)}(${a.start}~${a.end})와 ${label(b)}(${b.start}~${b.end})가 겹쳐서 놓을 수 없습니다`, a.lines ? '동시에 띄우려면 add_track으로 글자 트랙을 하나 더 만들고 track에 그 id를 적는다' : '비어 있는 자리로 at을 바꾸거나, 있던 것을 먼저 옮기거나 뺀다. 영상을 겹쳐 두려면 add_track으로 영상 트랙을 하나 더 만든다')
}
