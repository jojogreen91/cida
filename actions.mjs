// CIDA의 기능 전부. 화면의 버튼도, MCP로 붙은 AI도 여기 있는 것만 쓴다.
// 새 기능은 여기에 하나 추가하면 끝이다: 화면은 POST /api/do/<이름>, AI는 MCP 도구 <이름>으로 바로 쓸 수 있다.
//
//   이름: { title, about, input, need, read?, run(ctx, args) }     보거나 시키는 일
//   이름: { title, about, input, need, edit(project, args, ctx) }  편집. 고친 뒤 검사, 저장, 되돌리기는 store.mjs가 해 준다
//   edit는 { note: '사용자에게 보일 한마디', clip?: 'V1' }를 돌려준다
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FPS, FORMATS, RATIOS, QUALITIES, METERS, LOOK_SCHEMA, TEXT_LOOK, MEDIA, fail, checkSettings, fontList, rateOf, sizeOf, renderSizes, renderPlan, kind, label, speed, fit, trimLimit, trimEnd, slidePoints, splitLevels, LEVELS, changeFps, byStart, timecode } from './lib.mjs'
import { ROOT, PROJECTS, projectDir, listProjects, remember, idOf, read, edit, step, alone, mediaPath, writeFile, pretty } from './store.mjs'
import { info, thumb, listSources, addSource } from './media.mjs'
import { listDocs, readDoc, writeDoc, editDoc, moveDoc, removeDoc, addDoc, docFile } from './docs.mjs'

// ---- 입력 ----
const text = description => ({ type: 'string', description }), number = description => ({ type: 'number', description }), yes = description => ({ type: 'boolean', description })
const time = description => ({ type: 'string', description: `${description}. 프레임 번호 "120", 초 "5s"(가장 가까운 프레임으로 맞춘다), 분:초:프레임 "00:05:00" 중 하나`, time: true })
const DOC = text('문서 이름. list_docs에 나온 그대로. 예: 컨셉.md')
const CLIP = text('클립 id. get_project에 나온다'), TRACK = text('트랙 id. 그 종류의 트랙이 하나뿐이면 비워도 된다')
const LINES = { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, ...LOOK_SCHEMA }, required: ['text'] }, description: '자막 줄들. 줄마다 모양을 따로 줄 수도 있다' }
const EASE = text('곡선 모양. linear 일정하게, smooth 부드럽게 시작해 부드럽게 끝(기본), slow 천천히 시작, fast 빠르게 시작, hold 그대로 있다가 끝에서 한 번에. 직접 그리려면 "x1,y1,x2,y2"(CSS cubic-bezier와 같은 0~1 숫자 네 개). 예: "0.7,0,0.9,0.4"')
const LOOKS = { type: 'object', properties: LOOK_SCHEMA, description: '바꿀 모양만 적는다. 안 적은 것은 그대로다' }
const OFF = { type: 'array', items: { type: 'string' }, description: '따로 정한 모양 중 지워서 원래대로 돌릴 이름들. 예: ["color"]' }
const SETTINGS = { ratio: { type: 'string', enum: RATIOS.map(r => r[0]), description: '화면 비율' }, quality: { type: 'integer', enum: QUALITIES.map(q => q[0]), description: '화질. 짧은 변의 픽셀' }, width: { type: 'integer', description: '비율과 화질 대신 크기를 직접 정할 때' }, height: { type: 'integer', description: 'width와 같이 쓴다' }, fps: { type: 'number', enum: Object.keys(FPS).map(Number).sort((a, b) => a - b), description: '초당 프레임' } }
const RENDER = { format: { type: 'string', enum: Object.keys(FORMATS), description: `파일 형식. ${Object.entries(FORMATS).map(([k, [name, use]]) => `${k}: ${name}. ${use}`).join(' / ')} 비우면 지난번에 고른 형식, 없으면 h264` }, quality: { type: 'integer', enum: QUALITIES.map(q => q[0]), description: '크기. 짧은 변의 픽셀(1080이면 Full HD, 2160이면 4K). 비율은 프로젝트 그대로다. 비우면 프로젝트 크기' } }

const GRID = { bpm: number('음악의 빠르기. 1분에 4분음표가 몇 번인지. 0이면 박자를 끈다'), meter: { type: 'string', enum: METERS, description: '박자. 비우면 4/4' }, bar1: number('음악의 첫 마디가 시작하는 초. 비우면 0') }

export function toFrame(value, fps) { // 프레임, 초, 분:초:프레임을 정수 프레임으로
  const s = String(value).trim(), n = Math.round(fps); let m
  if (/^\d+$/.test(s)) return Number(s)
  if ((m = /^(\d+(?:\.\d+)?)s$/.exec(s))) return Math.round(Number(m[1]) * rateOf(fps))
  if ((m = /^(\d+):(\d{2}):(\d{2})$/.exec(s)) && Number(m[2]) < 60 && Number(m[3]) < n) return (Number(m[1]) * 60 + Number(m[2])) * n + Number(m[3])
  throw fail(400, `시간을 읽지 못했습니다: "${s}". 프레임 번호 "120", 초 "5s", 분:초:프레임 "00:05:00"으로 적어 주세요`)
}
const TYPES = { string: v => typeof v === 'string', number: v => Number.isFinite(v), integer: Number.isInteger, boolean: v => typeof v === 'boolean', array: Array.isArray, object: v => v && typeof v === 'object' && !Array.isArray(v) }
function checkInput(name, a, args) {
  for (const k of Object.keys(args)) if (!Object.hasOwn(a.input, k)) throw fail(400, `${name}에 '${k}'라는 값은 없습니다. 쓸 수 있는 것: ${Object.keys(a.input).join(', ') || '없음'}`)
  for (const k of a.need || []) if (args[k] == null) throw fail(400, `${name}에는 '${k}'가 필요합니다: ${a.input[k].description}`)
  for (const [k, v] of Object.entries(args)) {
    const s = a.input[k]; if (v == null) { delete args[k]; continue }
    if (!(s.time && Number.isInteger(v)) && !TYPES[s.type](v)) throw fail(400, `'${k}' 값의 종류가 다릅니다. ${s.type}이어야 합니다: ${s.description}`)
    if (s.enum && !s.enum.includes(v)) throw fail(400, `'${k}'는 ${s.enum.join(', ')} 중 하나여야 합니다`)
  }
}

// ---- 편집 도우미 ----
const all = p => p.tracks.flatMap(t => t.items)
function clipOf(p, id) { for (const track of p.tracks) { const item = track.items.find(i => i.id === id); if (item) return { track, item } } throw fail(404, `'${id}'라는 클립이 없습니다`) }
function trackOf(p, type, id) {
  const same = p.tracks.filter(t => t.type === type); if (!id && type === 'video' && same.length > 1) throw fail(400, `영상 트랙이 여러 개입니다. track에 어느 트랙인지 적어 주세요: ${same.map(t => `${t.id}(${t.name})`).join(', ')}`)
  const t = id ? p.tracks.find(t => t.id === id) : p.tracks.find(t => t.type === type); if (!t) throw fail(404, '그런 트랙이 없습니다'); if (t.type !== type) throw fail(400, `${t.name} 트랙에는 넣을 수 없습니다`); return t }
const newId = (list, letter) => { let n = 1; while (list.some(x => x.id === letter + n)) n++; return letter + n }
async function sourceEnd(ctx, p, src) { if (!src || kind(src) === 'image') return null; const d = (await ctx.info(src)).duration; if (!d) throw fail(400, `${label({ src })}의 길이를 알 수 없습니다`); return Math.max(1, Math.floor(d * rateOf(p.fps) + .01)) }
const endOf = t => Math.max(0, ...t.items.map(i => i.end))
const roomAfter = (t, start) => Math.min(Infinity, ...t.items.filter(i => i.start > start).map(i => i.start)) - start
function look(target, given, off) { const o = { ...target, ...given }; for (const k of off || []) delete o[k]; return Object.keys(o).length ? o : undefined }
const put = (o, k, v) => { if (v === undefined) delete o[k]; else o[k] = v }
function settings(a, base = {}) {
  let { width = base.width, height = base.height } = a
  if ((a.width == null) !== (a.height == null)) throw fail(400, 'width와 height는 같이 적어 주세요')
  if (a.width == null && (a.ratio || a.quality)) {
    const now = base.width && RATIOS.flatMap(r => QUALITIES.map(([q]) => [r[0], q, ...sizeOf(r, q)])).find(x => x[2] === base.width && x[3] === base.height), ratio = a.ratio || now?.[0]
    if (!ratio) throw fail(400, '화면 비율을 정해 주세요'); [width, height] = sizeOf(RATIOS.find(r => r[0] === ratio), a.quality || now?.[1] || 1080)
  }
  return checkSettings({ width, height, fps: a.fps ?? base.fps })
}

function gridOf(a, base) { // 박자는 없어도 된다(null)
  if (a.bpm == null && a.meter == null && a.bar1 == null) return base ?? null; if (a.bpm === 0) return null
  const bpm = a.bpm ?? base?.bpm; if (bpm == null) throw fail(400, 'bpm도 같이 적어 주세요'); if (!(bpm >= 20 && bpm <= 400)) throw fail(400, 'bpm은 20~400입니다')
  return { bpm, meter: a.meter ?? base?.meter ?? '4/4', bar1: a.bar1 ?? base?.bar1 ?? 0 }
}

// ---- 렌더링: render.mjs를 따로 돌리고, 진행 상황은 render.json으로 본다 ----
const run = promisify(execFile), isRenderer = pid => run('ps', ['-o', 'command=', '-p', String(pid)]).then(r => r.stdout.includes('render.mjs'), () => false)
export async function renderState(dir) {
  const st = await fsp.readFile(path.join(dir, 'render.json'), 'utf8').then(JSON.parse).catch(() => ({ state: 'none' }))
  if (st.state === 'running' && !await isRenderer(st.pid)) return { ...st, state: 'failed', step: '실패했습니다', error: '렌더링이 도중에 꺼졌습니다' }
  if (st.state === 'done' && !fs.existsSync(path.join(dir, st.file))) return { state: 'none', settings: st.settings }
  if (st.state === 'done') st.fresh = (await fsp.stat(path.join(dir, 'project.json'))).mtimeMs <= Date.parse(st.started) // 렌더링한 뒤로 편집이 그대로인지
  return st
}
async function planRender(dir, a) { // 고른 형식과 크기로 무엇이 나올지. 고르지 않은 것은 지난번 형식과 프로젝트 크기
  const { project: p } = await read(dir), st = await renderState(dir), size = renderSizes(p).find(x => a.quality ? x[0] === a.quality : x[2] === p.width && x[3] === p.height); if (!size) throw fail(400, `이 프로젝트는 그 크기로 렌더링할 수 없습니다. 쓸 수 있는 quality: ${renderSizes(p).map(x => x[0]).filter(Boolean).join(', ')}`)
  const format = [a.format, st.settings?.format, p.format, 'h264'].find(f => FORMATS[f]), settings = { width: size[2], height: size[3], fps: p.fps, format }, plan = renderPlan(p), dots = (s, sec) => s.width * s.height * rateOf(s.fps) * sec
  const known = st.state === 'done' && st.settings?.format === format // 같은 형식으로 만든 것이 있으면 거기에 견주고, 없으면 넉넉하게 잡는다
  return { settings, plan, upto: !known, bytes: Math.round(known ? st.bytes * dots(settings, plan.seconds) / dots(st.settings, st.seconds) : dots(settings, plan.seconds) * FORMATS[format][3] / 8) }
}

export const picked = new Set([PROJECTS]) // 새 프로젝트는 기본 폴더나, 사용자가 맥의 폴더 창에서 고른 곳에만 만든다

export const ACTIONS = {
  // ---- 프로젝트 ----
  list_projects: { title: '프로젝트 목록', about: '프로젝트들을 마지막으로 연 순서로 보여 준다.', input: {}, read: true, global: true, run: () => ({ place: pretty(PROJECTS), projects: listProjects() }) },
  create_project: {
    title: '새 프로젝트', about: '새 프로젝트를 만든다. 비율과 초당 프레임은 사용자가 정하는 것이니 모르면 먼저 물어본다. 비율+화질이나 width+height 중 하나로 크기를 정한다.', global: true,
    input: { name: text('이름. 글자, 숫자, 띄어쓰기, -, _'), ...SETTINGS, ...GRID, dir: text('화면에서 고른 저장 폴더. 비우면 기본 폴더. AI는 비워 둔다') }, need: ['name', 'fps'],
    async run(ctx, a) {
      const name = a.name.trim().normalize('NFC'), s = settings(a), grid = gridOf(a), place = a.dir || PROJECTS
      if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,60}$/u.test(name)) throw fail(400, '이름에는 글자, 숫자, 띄어쓰기만 써 주세요')
      if (!picked.has(place)) throw fail(403, '저장할 곳을 다시 골라 주세요')
      const dir = path.join(place, name); if (fs.existsSync(dir)) throw fail(409, '같은 이름이 이미 있습니다')
      await fsp.mkdir(path.join(dir, 'sources'), { recursive: true })
      await writeFile(path.join(dir, 'project.json'), JSON.stringify({ name, ...s, unit: 'frame', grid, roots: {}, styles: {}, tracks: [{ id: 'video', type: 'video', name: '영상', items: [] }, { id: 'text', type: 'text', name: '글자', items: [] }, { id: 'audio', type: 'audio', name: '소리', items: [] }] }, null, 1) + '\n')
      remember(dir); return { note: `${name} 만들었습니다`, id: idOf(dir), dir, ...s, next: '이 영상에 대해 쓴 글과 참고 자료는 write_doc과 add_doc으로 이 프로젝트에 남긴다' }
    },
  },
  open_project: { title: '프로젝트 열기', about: '사용자의 화면에 이 프로젝트를 띄운다. 사용자가 열어 달라고 했을 때만 쓴다.', input: {}, need: ['project'], run(ctx) { remember(ctx.dir); if (ctx.from === 'mcp') ctx.tell?.({ open: idOf(ctx.dir) }); return { note: '열었습니다' } } },
  get_project: {
    title: '프로젝트 보기', about: '편집 내용 전부(설정, 트랙, 클립, 자막, 스타일)와 전체 길이, 사용자가 지금 보고 있는 곳(view), 문서 목록(docs)을 보여 준다. 고치기 전에 먼저 본다. 시간은 모두 프레임이고 in~out은 원본에서 쓰는 구간이다. 사용자가 "여기", "이 클립"이라고 하면 view의 frame과 selected를, "이 문서"라고 하면 view의 doc을 본다. 작업을 시작할 때 docs에 문서가 있으면 read_doc으로 먼저 읽는다.', input: {}, read: true,
    async run(ctx) { const { project, rev } = await read(ctx.dir), end = Math.max(0, ...all(project).map(i => i.end)); return { project: { ...project, name: path.basename(ctx.dir) }, rev, length: end, timecode: timecode(end, project.fps).join(''), dir: ctx.dir, docs: (await listDocs(ctx.dir)).map(d => d.doc), view: await fsp.readFile(path.join(ctx.dir, 'view.json'), 'utf8').then(JSON.parse).catch(() => null) } },
  },
  set_project: {
    title: '프로젝트 설정', about: '화면 비율, 화질, 초당 프레임, 음악의 박자(bpm, meter, bar1)를 바꾼다. 적은 것만 바뀐다. 박자를 정하면 사용자가 눈금을 마디로 볼 수 있다. 초당 프레임을 바꾸면 모든 클립의 프레임 번호가, 크기를 바꾸면 글자 크기가 같이 맞춰진다. 파일 형식은 렌더링할 때 start_render에서 고른다.', input: { ...SETTINGS, ...GRID },
    edit(p, a) {
      const s = settings(a, p), k = s.width / p.width; p.grid = gridOf(a, p.grid)
      if (k !== 1) { // 글자 크기는 화면에 맞춰 같이 바뀐다
        const grow = o => { if (o?.size) o.size = Math.round(o.size * k * 1000) / 1000 }, texts = p.tracks.filter(t => t.type === 'text').flatMap(t => t.items), plain = texts.filter(i => (i.look?.size ?? p.styles?.[i.style]?.size) == null && i.lines.some(l => l.size == null))
        Object.values(p.styles || {}).forEach(grow); texts.forEach(i => { grow(i.look); i.lines.forEach(grow) }); plain.forEach(i => { i.look = { ...i.look, size: TEXT_LOOK.size * k } })
      }
      if (s.fps !== p.fps) changeFps(p, s.fps); Object.assign(p, s); return { note: '설정을 바꿨습니다' }
    },
  },
  set_status: { title: '하는 일 알리기', about: '오래 걸리는 일을 할 때 화면 위쪽에 지금 하는 일을 보여 준다. 끝나면 text를 비워서 지운다.', input: { text: text('예: 밤바다 만드는 중. 비우면 지운다') }, async run(ctx, a) { const f = path.join(ctx.dir, 'status.json'); if (a.text) await writeFile(f, JSON.stringify({ text: a.text })); else await fsp.rm(f, { force: true }); return {} } },

  // ---- 화면 조작: 화면의 버튼과 같은 일을 한다(web/screen.js). 그 프로젝트가 화면에 열려 있어야 한다 ----
  play: { title: '재생', about: '사용자의 화면에서 재생한다. clip을 적으면 그 클립만, at을 적으면 거기부터, 둘 다 비우면 지금 자리부터. 사용자가 보여 달라고 할 때 쓴다.', input: { at: time('재생을 시작할 자리'), clip: CLIP }, async run(ctx, a) { if (a.clip) clipOf((await read(ctx.dir)).project, a.clip); return ctx.screen('play', a) } },
  pause: { title: '멈춤', about: '재생을 멈춘다.', input: {}, run: ctx => ctx.screen('pause') },
  go_to: { title: '플레이헤드 옮기기', about: '사용자가 보는 자리를 옮긴다. 고친 곳을 보여 줄 때 쓴다.', input: { at: time('갈 자리') }, need: ['at'], run: (ctx, a) => ctx.screen('go_to', a) },
  select_clip: { title: '클립 고르기', about: '화면에서 클립을 고른 상태로 만들고 그 클립 맨 앞으로 간다. clip을 비우면 선택을 푼다.', input: { clip: CLIP }, async run(ctx, a) { if (a.clip) clipOf((await read(ctx.dir)).project, a.clip); return ctx.screen('select_clip', a) } },
  set_volume: { title: '미리보기 소리 크기', about: '화면에서 들리는 소리 크기만 바꾼다. 렌더링에는 영향이 없다.', input: { volume: number('0~100') }, need: ['volume'], run(ctx, a) { if (a.volume < 0 || a.volume > 100) throw fail(400, '0~100으로 적어 주세요'); return ctx.screen('set_volume', a) } },
  set_ruler: { title: '눈금 단위', about: '타임라인 눈금을 시간, 프레임, 마디 중 하나로 바꾼다. 마디로 보면 클립이 박자에 붙는다. 마디는 프로젝트에 bpm이 있어야 된다.', input: { unit: { type: 'string', enum: ['time', 'frame', 'bar'], description: 'time 시간, frame 프레임, bar 마디' } }, need: ['unit'], async run(ctx, a) { if (a.unit === 'bar' && !(await read(ctx.dir)).project.grid) throw fail(409, '프로젝트에 BPM이 없습니다. set_project의 bpm을 먼저 정해 주세요'); return ctx.screen('set_ruler', a) } },
  set_zoom: { title: '타임라인 확대', about: '타임라인을 확대하거나 축소한다. 0은 전체 보기, 100은 가장 크게, -100은 가장 작게.', input: { zoom: number('-100~100') }, need: ['zoom'], run(ctx, a) { if (a.zoom < -100 || a.zoom > 100) throw fail(400, '-100~100으로 적어 주세요'); return ctx.screen('set_zoom', a) } },

  // ---- 소스 ----
  list_sources: { title: '소스 목록', about: '프로젝트에 넣은 영상, 이미지, 소리 파일과 길이(초와 프레임), 크기를 보여 준다.', input: {}, read: true, async run(ctx) { const { project: p } = await read(ctx.dir); return { sources: await Promise.all((await listSources(ctx.dir)).map(async src => { const i = await ctx.info(src).catch(() => ({})), k = kind(src); return { src, kind: k, ...(k !== 'image' && { duration: i.duration ?? null, frames: i.duration ? Math.max(1, Math.floor(i.duration * rateOf(p.fps) + .01)) : null, sound: i.sound }), ...(k !== 'audio' && { width: i.width, height: i.height }) } })) } } },
  add_source: { title: '소스 추가', about: '이 컴퓨터에 있는 파일을 프로젝트의 소스로 복사한다. 소스 목록에만 들어가고 타임라인에는 놓지 않는다. 보고 참고만 할 파일은 소스가 아니라 add_doc으로 넣는다. 같은 이름이 있으면 새 이름을 붙인다.', input: { file: text('파일의 전체 경로'), name: text('저장할 이름. 내용을 알 수 있게 짓는다. 예: 밤바다-2.mp4. 비우면 원래 이름') }, need: ['file'], async run(ctx, a) { if (!path.isAbsolute(a.file) || !MEDIA.has(path.extname(a.file).toLowerCase())) throw fail(400, '영상, 음악, 이미지 파일의 전체 경로를 적어 주세요'); if (!fs.statSync(a.file, { throwIfNoEntry: false })?.isFile()) throw fail(404, '그 파일이 없습니다'); const src = await addSource(ctx.dir, a.name ? path.basename(a.name, path.extname(a.name)) + path.extname(a.file) : path.basename(a.file), fs.createReadStream(a.file)); return { note: `${label({ src })} 넣었습니다`, src } } },
  see_source: { title: '소스 장면 보기', about: '소스의 한 장면을 그림으로 보여 준다. 어느 구간을 쓸지 고를 때 본다.', input: { src: text('list_sources에 나온 src'), at: time('원본의 어디. 비우면 가운데') }, need: ['src'], read: true, async run(ctx, a) { if (kind(a.src) === 'audio') throw fail(400, '소리 파일은 그림이 없습니다'); const { project: p } = await read(ctx.dir), end = await sourceEnd(ctx, p, a.src), f = a.at ?? Math.floor((end || 0) / 2); if (end && f >= end) throw fail(400, `원본은 ${end}프레임까지입니다`); return { src: a.src, at: f, image: { mimeType: 'image/jpeg', data: await fsp.readFile(await thumb(await mediaPath(ctx.dir, a.src), Math.round(f / rateOf(p.fps) * 1000) / 1000, 360), 'base64') } } } },

  // ---- 문서: 이 영상에 대한 글과 자료. 영상에 직접 쓰는 파일은 소스다 ----
  list_docs: { title: '문서 목록', about: '이 영상에 대한 글과 자료를 보여 준다. 새로 쓰기 전에 이미 있는 문서를 고칠 일인지 먼저 본다.', input: {}, read: true, run: async ctx => ({ docs: await listDocs(ctx.dir) }) },
  read_doc: { title: '문서 읽기', about: '문서 하나를 읽는다. 이미지면 그림으로 보여 준다.', input: { doc: DOC }, need: ['doc'], read: true, async run(ctx, a) { const { file, ...r } = await readDoc(ctx.dir, a.doc); return { ...r, ...(r.kind === 'image' && ctx.from === 'mcp' && { image: { mimeType: 'image/jpeg', data: await fsp.readFile(await thumb(file, 0, 720), 'base64') } }), ...(!['text', 'image'].includes(r.kind) && { file }) } } },
  write_doc: {
    title: '문서 쓰기', about: `이 영상에 대해 쓴 글을 프로젝트에 저장한다. 영상을 만들면서 나온 글은 무엇이든 대화에만 두거나 다른 폴더에 파일로 만들지 말고 전부 여기에 쓴다. 사용자는 CIDA 화면의 문서 창에서 바로 읽는다. 문서 종류나 꼭 있어야 하는 문서는 없다. 필요한 것만 쓴다. 마크다운으로 쓰고, 넣어 둔 그림은 ![설명](색감.png)처럼 넣는다. 이미 있으면 거절하니 일부만 고칠 때는 edit_doc을 쓴다.`,
    input: { doc: text('저장할 이름. 내용을 알 수 있게 짓는다. 예: 컨셉.md. 문서가 많아져 묶어야 할 때만 "폴더/이름.md"로 적는다'), text: text('문서 전체. 마크다운'), overwrite: yes('이미 있는 문서를 통째로 새로 쓸 때만 켠다. 앞의 것은 history/docs에 남는다') }, need: ['doc', 'text'],
    async run(ctx, a) { const doc = await writeDoc(ctx.dir, a.doc, a.text, a.overwrite); return { note: '문서를 저장했습니다', doc } },
  },
  edit_doc: { title: '문서 고치기', about: '문서의 일부만 고친다. find와 replace로 한 곳을 바꾸거나, append로 맨 뒤에 덧붙인다. 정해진 것이 바뀌면 문서도 같이 고친다. 고치기 전의 것은 history/docs에 남는다. undo로는 되돌리지 못한다.', input: { doc: DOC, find: text('바꿀 글. 문서에 있는 그대로, 한 곳만 가리키게 적는다'), replace: text('find 대신 넣을 글. 지우려면 빈 글'), append: text('맨 뒤에 덧붙일 글. find와 같이 쓰지 않는다') }, need: ['doc'], async run(ctx, a) { return { note: '문서를 고쳤습니다', doc: await editDoc(ctx.dir, a.doc, a) } } },
  add_doc: { title: '자료 넣기', about: '이 컴퓨터에 있는 참고 이미지, PDF, 영상, 소리, 글 파일을 프로젝트의 문서로 복사한다. 보고 참고만 하는 것은 여기에, 영상에 직접 쓸 것은 add_source로 넣는다. 같은 이름이 있으면 새 이름을 붙인다.', input: { file: text('파일의 전체 경로'), folder: text('묶어 둘 폴더. 보통 비운다'), name: text('저장할 이름. 내용을 알 수 있게 짓는다. 비우면 원래 이름') }, need: ['file'], async run(ctx, a) { return { note: '자료를 넣었습니다', doc: await addDoc(ctx.dir, a.file, a.name, a.folder) } } },
  move_doc: { title: '문서 옮기기', about: '문서의 이름이나 폴더를 바꾼다. 다른 문서에 적힌 링크는 따라 바뀌지 않으니 필요하면 edit_doc으로 고친다.', input: { doc: DOC, to: text('새 이름. 예: 컨셉.md나 폴더/컨셉.md') }, need: ['doc', 'to'], async run(ctx, a) { return { note: '문서를 옮겼습니다', doc: await moveDoc(ctx.dir, a.doc, a.to) } } },
  remove_doc: { title: '문서 지우기', about: '문서를 지운다. 사용자가 원할 때만 한다. 지운 것은 kept에 남아 있어서, 되살리려면 그 경로를 add_doc으로 다시 넣는다.', input: { doc: DOC }, need: ['doc'], async run(ctx, a) { return { note: '문서를 지웠습니다', ...await removeDoc(ctx.dir, a.doc) } } },
  show_doc: { title: '문서 보여 주기', about: '사용자의 화면에 문서 창을 열어 이 문서를 보여 준다. 사용자가 보여 달라고 했을 때 쓴다. 프로젝트가 화면에 열려 있어야 한다.', input: { doc: DOC }, need: ['doc'], async run(ctx, a) { return ctx.screen('show_doc', { doc: (await docFile(ctx.dir, a.doc)).doc }) } },

  // ---- 클립 ----
  add_clip: {
    title: '클립 넣기', about: '영상, 이미지, 소리 소스를 타임라인에 놓는다. 소리 파일은 소리 트랙, 나머지는 영상 트랙에 들어간다. 영상 트랙이 여러 개면 track을 적는다. 아직 영상이 없는 컷은 src 없이 note와 length만 적으면 점선 자리로 보인다. note에는 장면 제목만 적는다(예: 밤바다). 겹치는 자리에는 못 놓는다.',
    input: { src: text('list_sources에 나온 src'), at: time('놓을 자리. 비우면 트랙 맨 뒤'), length: time('타임라인에서의 길이. 비우면 원본 길이(이미지는 3초), 뒤에 클립이 있으면 그 앞까지'), in: time('원본의 시작. 비우면 처음부터'), out: time('원본의 끝. length와 다르게 적으면 그만큼 빨라지거나 느려진다'), note: text('메모'), mute: yes('영상에 들어 있는 소리를 끈다'), track: TRACK },
    async edit(p, a, ctx) {
      if (!a.src && !a.note) throw fail(400, 'src나 note 중 하나는 필요합니다')
      const sound = a.src && kind(a.src) === 'audio', t = trackOf(p, sound ? 'audio' : 'video', a.track), src = a.src, max = src ? await ctx.end(p, src) : null, start = a.at ?? endOf(t), from = a.in ?? 0, still = max == null
      if (still && (a.in != null || a.out != null)) throw fail(400, '이미지에는 in과 out이 없습니다')
      if (!still && (from >= max || a.out > max || a.out <= from)) throw fail(400, `원본은 0~${max}프레임입니다`)
      const room = roomAfter(t, start), len = a.length ?? Math.min(room, still ? 3 * Math.round(p.fps) : (a.out ?? max) - from)
      if (len < 1 || t.items.some(i => i.start <= start && start < i.end)) throw fail(409, '이미 클립이 있어 자리가 모자랍니다')
      const out = still ? null : a.length != null && a.out != null ? a.out : from + len
      if (!still && out > max) throw fail(400, `원본이 모자랍니다. ${from}프레임부터는 ${max - from}프레임까지 쓸 수 있습니다`)
      if (sound && out - from !== len) throw fail(400, '소리는 빠르기를 바꿀 수 없습니다. length를 비우거나 out - in과 같게 적어 주세요')
      const clip = newId(all(p), sound ? 'A' : 'V'); t.items.push({ id: clip, start, end: start + len, ...(src && { src }), ...(!still && { in: from, out }), ...(a.note && { note: a.note }), ...(a.mute && { mute: true }) }); byStart(t)
      return { note: `${label({ src, note: a.note })} 넣었습니다`, clip }
    },
  },
  replace_clip: {
    title: '클립의 소스 바꾸기', about: '자리와 길이는 그대로 두고 소스만 바꾼다. 빈 컷을 채울 때도 쓴다. 새 소스가 짧으면 느려진다.', input: { clip: CLIP, src: text('list_sources에 나온 src'), in: time('원본의 시작. 비우면 처음부터') }, need: ['clip', 'src'],
    async edit(p, a, ctx) {
      const { track, item } = clipOf(p, a.clip); if (track.type === 'text' || (track.type === 'audio') !== (kind(a.src) === 'audio')) throw fail(400, '종류가 다른 소스로는 바꿀 수 없습니다')
      const max = await ctx.end(p, a.src), from = a.in ?? 0; if (max != null && from >= max) throw fail(400, `원본은 0~${max}프레임입니다`)
      if (max == null && a.in != null) throw fail(400, '이미지에는 in이 없습니다')
      item.src = a.src; delete item.in; delete item.out; delete item.note
      if (max != null) { item.in = from; item.out = Math.min(max, from + item.end - item.start); if (track.type === 'audio') item.end = item.start + item.out - from }
      return { note: `${label(item)} 넣었습니다`, clip: item.id }
    },
  },
  move_clip: {
    title: '클립 옮기기', about: '클립이나 자막을 다른 시간이나 같은 종류의 다른 트랙으로 옮긴다. 길이는 그대로다. 겹치는 자리에는 못 놓는다.', input: { clip: CLIP, at: time('새 시작 자리. 비우면 시간은 그대로'), track: text('옮길 트랙 id. 비우면 트랙은 그대로') }, need: ['clip'],
    edit(p, a) {
      if (a.at == null && !a.track) throw fail(400, 'at이나 track을 적어 주세요'); const { track, item } = clipOf(p, a.clip), to = a.track ? trackOf(p, track.type, a.track) : track, at = a.at ?? item.start
      item.end += at - item.start; item.start = at; if (to !== track) { track.items = track.items.filter(i => i !== item); to.items.push(item) } byStart(to); return { note: `${label(item)} 옮겼습니다`, clip: item.id }
    },
  },
  swap_clips: {
    title: '자리 바꾸기', about: '같은 트랙의 두 클립이 자리를 맞바꾼다. 각자 상대의 자리 길이에 맞춰진다.', input: { a: CLIP, b: CLIP }, need: ['a', 'b'],
    async edit(p, x, ctx) { const { track, item: a } = clipOf(p, x.a), { track: other, item: b } = clipOf(p, x.b); if (track !== other || a === b) throw fail(400, '같은 트랙의 다른 두 클립이어야 합니다'); if (track.type === 'audio') throw fail(400, '소리는 자리를 맞바꿀 수 없습니다. move_clip을 써 주세요'); const was = [a.start, a.end], ends = [await ctx.end(p, a.src), await ctx.end(p, b.src)]; fit(a, b.start, b.end, ends[0]); fit(b, ...was, ends[1]); byStart(track); return { note: `${label(a)} ↔ ${label(b)} 자리를 바꿨습니다` } },
  },
  trim_clip: {
    title: '클립 자르기', about: '영상, 이미지, 소리, 자막의 앞이나 뒤를 프레임 단위로 잘라 낸다. 클립이나 자막의 시작이나 끝을 당기거나 늘린다. 빠르기는 그대로고 원본에서 쓰는 구간이 같이 바뀐다. 끝을 바꿀 때 바로 뒤에 붙어 있는 클립은 앞부분이 같이 밀려서 빈틈이 안 생긴다.', input: { clip: CLIP, start: time('새 시작'), end: time('새 끝') }, need: ['clip'],
    async edit(p, a, ctx) {
      const { track, item } = clipOf(p, a.clip), max = await ctx.end(p, item.src); if (a.start == null && a.end == null) throw fail(400, 'start나 end를 적어 주세요')
      if (a.end != null && a.end !== item.end) {
        const { wall } = trimLimit(track, item, max); if (a.end <= (a.start ?? item.start)) throw fail(400, '끝이 시작보다 뒤여야 합니다'); if (a.end > wall) throw fail(409, `${label(item)}의 끝은 ${wall}프레임까지만 늘릴 수 있습니다`)
        trimEnd(track, item, a.end, max)
      }
      if (a.start != null && a.start !== item.start) {
        if (a.start >= item.end) throw fail(400, '시작이 끝보다 앞이어야 합니다')
        if (item.out != null) { const from = Math.round((item.in || 0) + (a.start - item.start) * speed(item)); if (from < 0) throw fail(409, `원본 앞쪽이 모자랍니다. 시작은 ${item.start - Math.floor((item.in || 0) / speed(item))}프레임까지만 당길 수 있습니다`); item.in = Math.min(from, item.out - 1) }
        slidePoints(item, a.start - item.start); item.start = a.start
      }
      return { note: `${label(item)} 길이를 바꿨습니다`, clip: item.id }
    },
  },
  split_clip: {
    title: '클립 나누기', about: '클립이나 자막을 한 자리에서 둘로 나눈다. 소리, 영상, 이미지, 자막 모두 된다. 나누기만 하면 재생은 그대로다. 가운데를 들어내려면 두 번 나누고 remove_clip으로 가운데를 뺀다(뒤는 저절로 당겨지지 않으니 move_clip으로 옮긴다). 앞이나 뒤만 잘라 내려면 trim_clip이 쉽다. 페이드 인은 앞 클립에, 페이드 아웃은 뒤 클립에 남는다.',
    input: { clip: CLIP, at: time('나눌 자리. 클립 안의 시간이 아니라 타임라인의 시간이다. 이 프레임부터 뒤 클립이 된다') }, need: ['clip', 'at'],
    edit(p, a) {
      const { track, item } = clipOf(p, a.clip); if (a.at <= item.start || a.at >= item.end) throw fail(400, `나눌 자리는 클립 안이어야 합니다(${item.start + 1}~${item.end - 1}프레임)`)
      const k = a.at - item.start, [front, back] = splitLevels(item, k), next = { ...structuredClone(item), id: newId(all(p), /^[A-Z]/.exec(item.id)?.[0] ?? 'V'), start: a.at }
      if (item.out != null) { const cut = Math.round((item.in || 0) + k * speed(item)); if (cut <= (item.in || 0) || cut >= item.out) throw fail(400, '원본이 너무 짧아 여기서는 나눌 수 없습니다'); next.in = cut; item.out = cut }
      item.end = a.at; for (const x of Object.keys(LEVELS)) { put(item, x, front[x]); put(next, x, back[x]) }
      track.items.push(next); byStart(track); return { note: `${label(item)} 둘로 나눴습니다`, clip: item.id, next: next.id }
    },
  },
  set_clip: {
    title: '클립 고치기', about: '자리는 그대로 두고 원본에서 쓸 구간, 영상 소리 끄기, 메모를 바꾼다. in~out이 타임라인 길이보다 길면 빨라지고 짧으면 느려진다. in만 적으면 빠르기는 그대로고 쓰는 구간이 옮겨진다.', input: { clip: CLIP, in: time('원본의 시작'), out: time('원본의 끝'), mute: yes('영상에 들어 있는 소리를 끈다'), note: text('메모. 빈 글자면 지운다') }, need: ['clip'],
    async edit(p, a, ctx) {
      const { track, item } = clipOf(p, a.clip); if (track.type === 'text') throw fail(400, '자막은 set_subtitle로 고쳐 주세요')
      if (a.in != null || a.out != null) {
        if (item.out == null) throw fail(400, '이 클립에는 원본 구간이 없습니다'); const max = await ctx.end(p, item.src), was = item.out - (item.in || 0); if (a.in != null) item.in = a.in; item.out = a.out ?? item.in + was
        if (item.in >= item.out || item.out > max) throw fail(400, `원본은 0~${max}프레임입니다`); if (track.type === 'audio' && item.out - item.in !== item.end - item.start) throw fail(400, '소리는 빠르기를 바꿀 수 없습니다. 길이는 trim_clip으로 바꿔 주세요')
      }
      if (a.mute != null) { if (track.type !== 'video') throw fail(400, 'mute는 영상 클립에만 쓸 수 있습니다'); put(item, 'mute', a.mute || undefined) } if (a.note != null) put(item, 'note', a.note || undefined)
      return { note: `${label(item)} 고쳤습니다`, clip: item.id }
    },
  },
  set_fade: {
    title: '페이드', about: '클립의 처음과 끝에 페이드 인, 페이드 아웃을 넣거나 바꾼다. 소리 클립은 소리가, 영상과 이미지 클립은 화면(검정에서, 검정으로)과 그 영상의 소리가 같이 바뀐다. 자막은 글자가 서서히 나타나고 사라진다. 적은 것만 바뀐다. 클립을 자르거나 늘려도 페이드는 양 끝에 붙어 있다. 중간에서 크기를 바꾸려면 set_curve. 둘을 같이 쓰면 곱해진다.',
    input: { clip: CLIP, in: time('페이드 인 길이. 0이면 없앤다'), out: time('페이드 아웃 길이. 0이면 없앤다'), inEase: EASE, outEase: EASE, target: { type: 'string', enum: [...Object.keys(LEVELS), 'both'], description: 'volume 소리만, light 화면만, both 둘 다. 비우면 소리 클립은 volume, 자막은 light, 영상은 both' } }, need: ['clip'],
    edit(p, a) {
      const { track, item } = clipOf(p, a.clip); if (['in', 'out', 'inEase', 'outEase'].every(k => a[k] == null)) throw fail(400, 'in, out, inEase, outEase 중 하나는 적어 주세요')
      const to = a.target ?? { audio: 'volume', text: 'light' }[track.type] ?? 'both'; if (track.type === 'text' && to !== 'light') throw fail(400, '자막에는 light만 쓸 수 있습니다'); if (track.type === 'audio' && to !== 'volume') throw fail(400, '소리 클립에는 volume만 쓸 수 있습니다')
      for (const side of ['in', 'out']) if (a[side] > item.end - item.start) throw fail(400, `클립 길이(${item.end - item.start}프레임)보다 긴 페이드는 넣을 수 없습니다`)
      for (const k of to === 'both' ? Object.keys(LEVELS) : [to]) {
        const s = { ...item[k] }; for (const side of ['in', 'out']) { const e = side + 'Ease'; if (a[side] != null) put(s, side, a[side] || undefined); if (a[e] != null) { if (!s[side]) throw fail(400, `${side} 길이를 먼저 정해 주세요`); s[e] = a[e] } if (!s[side]) delete s[e] }
        put(item, k, Object.keys(s).length ? s : undefined)
      }
      return { note: `${label(item)} 페이드를 바꿨습니다`, clip: item.id }
    },
  },
  set_curve: {
    title: '크기 곡선', about: '클립의 소리 크기나 화면 밝기를 점을 찍은 그래프로 자유롭게 바꾼다. 중간에 소리를 줄였다 키우기, 박자마다 끊기, 화면을 깜빡이기 등. 점 사이는 앞 점의 ease 모양으로 이어진다. 첫 점 앞은 첫 점의 크기, 마지막 점 뒤는 마지막 점의 크기다. points는 통째로 바뀌니 일부만 고칠 때도 get_project에서 본 점을 전부 다시 적는다. 처음과 끝만 서서히 바꾸려면 set_fade가 쉽다.',
    input: { clip: CLIP, target: { type: 'string', enum: Object.keys(LEVELS), description: 'volume 소리 크기, light 화면 밝기(영상, 이미지)나 글자의 진하기(자막)' }, points: { type: 'array', description: '점의 목록. 빈 목록이면 곡선을 없앤다', items: { type: 'object', required: ['at', 'value'], properties: { at: { type: ['integer', 'string'], description: '클립 맨 앞에서 센 시간(타임라인의 시간이 아니다). 프레임 번호 120, 초 "5s", 분:초:프레임 "00:05:00"' }, value: { type: 'number', description: '크기. 0은 안 들리거나 안 보임, 1은 원래 크기. 1보다 키울 수는 없다' }, ease: EASE } } } }, need: ['clip', 'target', 'points'],
    edit(p, a) {
      const { track, item } = clipOf(p, a.clip); if ((track.type === 'text' && a.target !== 'light') || (track.type === 'audio' && a.target !== 'volume')) throw fail(400, '이 클립에는 쓸 수 없습니다. 소리 클립은 volume만, 자막은 light만 쓸 수 있습니다')
      const points = a.points.map(x => {
        const odd = Object.keys(x || {}).find(k => !['at', 'value', 'ease'].includes(k)); if (!x || typeof x !== 'object' || x.at == null || x.value == null || odd) throw fail(400, odd ? `점에 '${odd}'라는 값은 없습니다. 쓸 수 있는 것: at, value, ease` : '점마다 at과 value가 필요합니다')
        return { at: Number.isInteger(x.at) ? x.at : toFrame(x.at, p.fps), value: x.value, ...(x.ease != null && { ease: x.ease }) }
      }).sort((x, y) => x.at - y.at), s = { ...item[a.target] }
      put(s, 'points', points.length ? points : undefined); put(item, a.target, Object.keys(s).length ? s : undefined); return { note: `${label(item)} ${LEVELS[a.target]} 곡선을 ${points.length ? '바꿨습니다' : '없앴습니다'}`, clip: item.id }
    },
  },
  remove_clip: { title: '클립 빼기', about: '클립이나 자막을 타임라인에서 뺀다. 소스 파일은 남는다.', input: { clip: CLIP }, need: ['clip'], cut: true, edit(p, a, ctx) { const { track, item } = clipOf(p, a.clip); track.items = track.items.filter(i => i !== item); return { note: `${label(item)} 뺐습니다. ${ctx.from === 'mcp' ? 'undo로' : 'Cmd+Z로'} 되돌릴 수 있습니다` } } },

  // ---- 자막: 모양은 기본값 < 스타일 < look < 줄마다 적은 값 순서로 이긴다 ----
  list_fonts: { title: '글꼴 목록', about: '자막에 쓸 수 있는 글꼴. 전부 상업용으로 써도 된다. ko는 한국어로 부르는 이름, weights는 있는 굵기.', input: { lang: { type: 'string', enum: ['ko', 'en'], description: 'ko는 한글이 있는 글꼴, en은 영어만 있는 글꼴' } }, read: true, global: true, run: (ctx, a) => ({ fonts: fontList().filter(f => !a.lang || f.lang === a.lang).map(({ family, ko, lang, kind, weights }) => ({ family, ko, lang, kind, weights })) }) },
  add_subtitle: {
    title: '자막 넣기', about: '자막을 넣는다. 같은 종류의 자막이 여러 개면 set_style로 스타일을 만들어 style로 가리킨다. 동시에 여러 자막을 띄우려면 add_track으로 글자 트랙을 더 만든다.', input: { lines: LINES, at: time('나타나는 때'), end: time('사라지는 때'), style: text('프로젝트 스타일 이름'), look: LOOKS, track: TRACK }, need: ['lines', 'at', 'end'],
    edit(p, a) { const t = trackOf(p, 'text', a.track), clip = newId(all(p), 'T'); t.items.push({ id: clip, start: a.at, end: a.end, lines: a.lines, ...(a.style && { style: a.style }), ...(a.look && { look: a.look }) }); byStart(t); return { note: '자막을 넣었습니다', clip } },
  },
  set_subtitle: { title: '자막 고치기', about: '자막의 글이나 모양을 고친다. 시간은 move_clip과 trim_clip으로 바꾼다.', input: { clip: CLIP, lines: LINES, style: text('스타일 이름. 빈 글자면 스타일을 뗀다'), look: LOOKS, reset: OFF }, need: ['clip'], edit(p, a) { const { track, item } = clipOf(p, a.clip); if (track.type !== 'text') throw fail(400, '자막이 아닙니다'); if (a.lines) item.lines = a.lines; if (a.style != null) put(item, 'style', a.style || undefined); if (a.look || a.reset) put(item, 'look', look(item.look, a.look, a.reset)); return { note: '자막을 고쳤습니다', clip: item.id } } },
  set_style: { title: '자막 스타일', about: '이름 붙인 자막 모양을 만들거나 고친다. 이 스타일을 쓰는 자막이 전부 같이 바뀐다.', input: { name: text('예: 가사, 제목'), look: LOOKS, reset: OFF }, need: ['name'], edit(p, a) { if (!a.name.trim()) throw fail(400, '스타일 이름을 적어 주세요'); p.styles = { ...p.styles, [a.name]: look(Object.hasOwn(p.styles || {}, a.name) ? p.styles[a.name] : {}, a.look, a.reset) || {} }; const n = all(p).filter(i => i.style === a.name).length; return { note: `'${a.name}' 스타일을 정했습니다. 자막 ${n}개가 쓰고 있습니다` } } },
  remove_style: { title: '자막 스타일 지우기', about: '아무 자막도 쓰지 않는 스타일을 지운다.', input: { name: text('스타일 이름') }, need: ['name'], cut: true, edit(p, a) { if (!Object.hasOwn(p.styles || {}, a.name)) throw fail(404, '그런 스타일이 없습니다'); const n = all(p).filter(i => i.style === a.name).length; if (n) throw fail(409, `자막 ${n}개가 쓰고 있어서 지울 수 없습니다`); delete p.styles[a.name]; return { note: `'${a.name}' 스타일을 지웠습니다` } } },

  // ---- 트랙 ----
  add_track: {
    title: '트랙 추가', about: '영상이나 글자 트랙을 하나 더 만든다. 영상 트랙은 맨 위에 생기고, 위 트랙이 아래 트랙을 가린다. 위가 비었거나 숨겨졌거나 빈 컷(src 없음)이면 아래가 보인다. 예: 콘티 트랙 위에 완성된 컷을 하나씩 올린다. 가려진 영상은 소리도 안 난다. 글자 트랙은 여러 개가 동시에 보인다.', input: { type: { type: 'string', enum: ['video', 'text'], description: 'video는 영상 트랙, text는 글자 트랙' }, name: text('트랙 이름. 예: 콘티, 완성본. 비우면 번호를 붙인다') }, need: ['type'],
    edit(p, a) { const same = p.tracks.filter(t => t.type === a.type), track = newId(p.tracks, a.type), name = a.name?.trim() || `${a.type === 'video' ? '영상' : '글자'} ${same.length + 1}`, at = a.type === 'video' ? p.tracks.findIndex(t => t.type === 'video') : p.tracks.findLastIndex(t => t.type === 'text') + 1; p.tracks.splice(Math.max(0, at), 0, { id: track, type: a.type, name, items: [] }); return { note: `${name} 트랙을 만들었습니다`, track } },
  },
  set_track: {
    title: '트랙 고치기', about: '트랙을 끄고 켜거나, 이름을 바꾸거나, 위아래 순서를 바꾼다. 끈(hidden) 트랙은 미리보기와 렌더링에서 빠지고 소리도 안 난다. 클립은 그대로 남는다.', input: { track: text('트랙 id'), hidden: yes('true면 끄고 false면 켠다'), name: text('새 이름'), position: { type: 'integer', description: '같은 종류 안에서 몇 번째 줄에 둘지. 1이 맨 위. 영상은 위 트랙이 아래를 가린다' } }, need: ['track'],
    edit(p, a) {
      const t = p.tracks.find(t => t.id === a.track); if (!t) throw fail(404, '그런 트랙이 없습니다'); if (a.hidden != null) put(t, 'hidden', a.hidden || undefined); if (a.name?.trim()) t.name = a.name.trim()
      if (a.position != null) { // 같은 종류의 자리들 안에서만 순서를 바꾼다
        const seats = p.tracks.flatMap((x, n) => x.type === t.type ? [n] : []), order = seats.map(n => p.tracks[n]).filter(x => x !== t); if (a.position < 1 || a.position > seats.length) throw fail(400, `position은 1~${seats.length}입니다`)
        order.splice(a.position - 1, 0, t); seats.forEach((n, k) => p.tracks[n] = order[k])
      }
      return { note: `${t.name} 트랙을 ${a.hidden == null ? a.position != null ? '옮겼습니다' : '고쳤습니다' : a.hidden ? '껐습니다' : '켰습니다'}` }
    },
  },
  remove_track: { title: '트랙 지우기', about: '영상이나 글자 트랙을 지운다. 종류마다 하나는 남긴다. 클립이 있는 트랙은 clips를 true로 해야 클립까지 같이 지운다.', input: { track: text('트랙 id'), clips: yes('트랙에 있는 클립도 같이 지운다') }, need: ['track'], cut: true, edit(p, a) { const t = p.tracks.find(t => t.id === a.track); if (!t) throw fail(404, '그런 트랙이 없습니다'); if (t.type === 'audio' || p.tracks.filter(x => x.type === t.type).length < 2) throw fail(409, `${t.name} 트랙은 하나뿐이라 지울 수 없습니다`); if (t.items.length && !a.clips) throw fail(409, `${t.name} 트랙에 클립이 ${t.items.length}개 있습니다. 먼저 빼거나 옮겨 주세요. 같이 지우려면 clips를 true로, 안 보이게만 하려면 set_track의 hidden`); p.tracks = p.tracks.filter(x => x !== t); return { note: `${t.name} 트랙을 지웠습니다${t.items.length ? '. Cmd+Z로 되돌릴 수 있습니다' : ''}` } } },

  // ---- 되돌리기 ----
  undo: { title: '되돌리기', about: '마지막으로 고친 것 하나를 되돌린다. 사용자가 화면에서 고친 것도 포함되니 note로 무엇을 되돌렸는지 확인한다.', input: {}, run: ctx => step(ctx.dir, true) },
  redo: { title: '다시 하기', about: '되돌린 것을 다시 한다.', input: {}, run: ctx => step(ctx.dir, false) },

  // ---- 렌더링 ----
  plan_render: { title: '렌더링 미리 보기', about: '렌더링하면 어떤 파일이 나올지 미리 본다. 만들지는 않는다. 크기, 길이, 예상 용량(bytes. upto가 true면 보통 이보다 작다), 저장 위치, 비어 있는 곳을 채우는 방법(fills), 렌더링할 수 없는 까닭(blocked)을 보여 준다.', input: RENDER, read: true, run: async (ctx, a) => { const { settings, plan, bytes, upto } = await planRender(ctx.dir, a); return { settings, seconds: plan.seconds, bytes, upto, place: pretty(path.join(ctx.dir, 'renders')), fills: plan.fills, blocked: plan.blocked } } },
  start_render: {
    title: '렌더링 시작', about: '완성 영상을 만들기 시작한다. 사용자가 원할 때만 한다. 형식과 크기는 이번에 만드는 파일에만 적용되고 프로젝트는 바뀌지 않는다. 사용자가 용도(올리기, 다른 편집 프로그램에 넘기기)를 말하면 맞는 형식을 고른다. 결과는 프로젝트의 renders 폴더에 생긴다. 진행은 get_render로 본다.', input: RENDER,
    async run(ctx, a) {
      if ((await renderState(ctx.dir)).state === 'running') throw fail(409, '이미 렌더링하고 있습니다')
      const { settings: s, plan } = await planRender(ctx.dir, a); if (plan.blocked) throw fail(409, plan.blocked, '빈 컷은 replace_clip으로 채우거나 remove_clip으로 뺀다')
      const p = spawn(process.execPath, [path.join(ROOT, 'render.mjs'), ctx.dir, s.format, `${s.width}x${s.height}`], { stdio: 'ignore', detached: true }); p.on('error', console.error); p.unref()
      if (p.pid) { const file = path.join(ctx.dir, 'render.json'); await fsp.writeFile(file + '.new', JSON.stringify({ state: 'running', pid: p.pid, percent: 0, step: '준비하는 중', started: new Date().toISOString(), settings: s })); await fsp.rename(file + '.new', file) } // 바로 물어봐도 지난번 결과가 나오지 않게
      return { note: '렌더링을 시작했습니다', settings: s }
    },
  },
  get_render: { title: '렌더링 상태', about: '렌더링이 얼마나 됐는지, 끝났으면 파일과 검사 결과를 보여 준다. settings는 그 렌더링의 크기, 초당 프레임, 형식이다. state는 none, running, done, failed, cancelled. done일 때 fresh가 false면 렌더링한 뒤에 편집이 바뀐 것이다. warnings는 사용자에게 알려 줄 것이다.', input: {}, read: true, run: ctx => renderState(ctx.dir) },
  cancel_render: { title: '렌더링 취소', about: '하고 있는 렌더링을 멈춘다.', input: {}, async run(ctx) { const st = await renderState(ctx.dir); if (st.state === 'running') process.kill(st.pid, 'SIGTERM'); return {} } },

  read_guide: { title: 'CIDA 설명서', about: 'CIDA로 작업하는 방법. 처음 쓸 때 한 번 읽는다.', input: {}, read: true, global: true, run: async () => ({ guide: await fsp.readFile(path.join(ROOT, 'GUIDE.md'), 'utf8') }) },
}
const PROJECT = text('프로젝트 id나 이름. 비우면 마지막으로 연 프로젝트')
for (const a of Object.values(ACTIONS)) if (!a.global) a.input = { project: PROJECT, ...a.input }

// 기능 하나를 실행한다. 화면과 MCP가 모두 이 문을 지난다
export async function act(name, given = {}, { from = 'screen', tell, screen } = {}) {
  const a = Object.hasOwn(ACTIONS, name) && ACTIONS[name]; if (!a) throw fail(404, `'${name}'라는 기능은 없습니다`)
  if (!TYPES.object(given)) throw fail(400, '값은 {이름: 값} 모양이어야 합니다')
  const args = structuredClone(given); checkInput(name, a, args)
  if (a.global) return a.run({ from, tell }, args)
  const dir = projectDir(args.project); delete args.project
  const lengths = new Map(), ctx = { dir, from, tell, screen: (name, args = {}) => screen(idOf(dir), name, args), info: async src => info(await mediaPath(dir, src)) }
  ctx.end = (p, src) => { if (!lengths.has(src)) lengths.set(src, src ? mediaPath(dir, src).then(() => sourceEnd(ctx, p, src)) : null); return lengths.get(src) }
  const job = async () => {
    const times = Object.keys(args).filter(k => a.input[k].time); if (times.length) { const { fps } = (await read(dir)).project; for (const k of times) args[k] = toFrame(args[k], fps) }
    return a.edit ? edit(dir, p => a.edit(p, args, ctx)) : a.run(ctx, args)
  }
  return { of: path.basename(dir), ...await alone(dir, job) }
}
