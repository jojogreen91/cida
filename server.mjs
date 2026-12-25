// CIDA 서버: 화면을 띄우고, 기능(actions.mjs)을 화면과 AI(MCP)에 열어 주고, 파일이 바뀌면 화면에 바로 알려 준다.
// 외부 패키지 없음. 실행: node server.mjs  ->  http://localhost:4777
import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pipeline } from 'node:stream/promises'
import { MIME, fail } from './lib.mjs'
import { ROOT, PROJECTS, allDirs, hasProject, idOf, projectDir, recent, remember, onRemember, pretty, writeFile, mediaPath } from './store.mjs'
import { thumb, peaks, infoFile, addSource } from './media.mjs'
import { docFile } from './docs.mjs'
import { act, renderState, picked } from './actions.mjs'
import { handle, connected, newSession, seen, left } from './mcp.mjs'
import { apps, connect, invite, nameOf } from './setup.mjs'

const run = promisify(execFile), PORT = Number(process.env.PORT || 4777)

async function pickFolder(prompt) { // 맥의 폴더 창
  try { return (await run('osascript', ['-e', 'on run {msg, start}', '-e', 'activate', '-e', 'return POSIX path of (choose folder with prompt msg default location (POSIX file start))', '-e', 'end run', prompt, PROJECTS])).stdout.trim().replace(/(.)\/$/, '$1') }
  catch (e) { if (/-128/.test(e.stderr || '')) return null; throw fail(500, '폴더 창을 열지 못했습니다') }
}

// ---- 주고받기 ----
async function sendFile(req, res, file, cache = 'no-cache') {
  const { size } = await fsp.stat(file)
  const head = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': cache }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  let start = 0, end = size - 1, status = 200
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end() }
    status = 206; head['Content-Range'] = `bytes ${start}-${end}/${size}`
  }
  res.writeHead(status, { ...head, 'Content-Length': end - start + 1 })
  await pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {}) // 재생 위치를 옮기면 브라우저가 연결을 끊는다
}
async function body(req, limit = 5e6) {
  const list = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw fail(413, '파일이 너무 큽니다'); list.push(c) }
  try { return JSON.parse(Buffer.concat(list).toString('utf8') || '{}') } catch { throw fail(400, '보낸 내용을 읽지 못했습니다') }
}
const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)) }

// ---- 바뀐 것 알리기 ----
const clients = new Set(), timers = new Map(), watching = new Set()
const tell = data => clients.forEach(c => c.write(`data: ${JSON.stringify(data)}\n\n`))
const soon = (key, data) => { clearTimeout(timers.get(key)); timers.set(key, setTimeout(() => tell(data), 80)) }
function changed(file) {
  const dir = allDirs().find(d => file.startsWith(d + path.sep))
  if (!dir || /project\.json$/.test(file)) soon('list', { list: true })
  if (!dir) return
  const id = idOf(dir), rel = file.slice(dir.length + 1)
  if (rel === 'render.json') return tell({ id, render: true })
  if (rel === 'docs' || rel.startsWith('docs' + path.sep)) return /\/\.|\.tmp$/.test(rel) ? undefined : soon(id + ' docs', { id, docs: true })
  if (rel === 'project.json' || rel === 'status.json' || rel.startsWith('sources/')) soon(id, { id })
}
function watch(dir) {
  if (watching.has(dir) || (dir !== PROJECTS && dir.startsWith(PROJECTS + path.sep))) return
  try { const w = fs.watch(dir, { recursive: true }, (_, f) => f && changed(path.join(dir, f))); w.on('error', () => watching.delete(dir)); watching.add(dir) } catch {}
}
watch(PROJECTS); recent().filter(x => hasProject(x.dir)).forEach(x => watch(x.dir)); onRemember(watch)

// 화면 조작(재생, 이동…)은 화면에 부탁하고, 화면이 했다고 답할 때까지 기다린다
const asked = new Map(); let turn = 0
function screen(id, name, args) {
  return new Promise((ok, no) => {
    const n = ++turn, t = setTimeout(() => { asked.delete(n); no(fail(409, '이 프로젝트가 화면에 열려 있지 않습니다. open_project로 먼저 열어 주세요')) }, 1500)
    asked.set(n, () => { clearTimeout(t); asked.delete(n); ok({ note: '화면에서 했습니다' }) }); tell({ id, ask: { n, name, args } })
  })
}
const how = { tell, screen }
const ai = () => ({ connected: connected().map(nameOf), apps: apps(), invite })

// ---- 화면에만 필요한 것: 맥의 폴더 창, 파일 올리기, 보고 있는 곳, Finder. 편집은 전부 do로 간다 ----
const SCREEN = {
  'POST do': async (req, res, name) => json(res, await act(name, await body(req), { from: 'screen', ...how })),
  'POST done': (req, res, n) => { asked.get(Number(n))?.(); json(res, {}) },
  'GET ai': (req, res) => json(res, ai()),
  'POST connect': async (req, res, id) => { await connect(id); json(res, ai()) },
  'GET events': (req, res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); res.write(':\n\n'); clients.add(res); req.on('close', () => clients.delete(res)) },
  'GET status': async (req, res, id) => { // 지금 하는 일. 30분 지난 건 옛날 것으로 본다
    const file = path.join(projectDir(id), 'status.json'), st = await fsp.stat(file).catch(() => null)
    json(res, { text: st && Date.now() - st.mtimeMs < 18e5 ? await fsp.readFile(file, 'utf8').then(t => JSON.parse(t).text).catch(() => '') || '' : '' })
  },
  'PUT view': async (req, res, id) => { await writeFile(path.join(projectDir(id), 'view.json'), JSON.stringify(await body(req), null, 1)); json(res, {}) },
  'POST upload': async (req, res, id, q) => json(res, { src: await addSource(projectDir(id), q.get('name'), req) }),
  'POST open-folder': async (req, res) => { const dir = await pickFolder('열 CIDA 프로젝트 폴더를 골라 주세요'); if (!dir) return json(res, {}); if (!hasProject(dir)) throw fail(400, 'CIDA 프로젝트 폴더가 아닙니다'); remember(dir); json(res, { id: idOf(dir) }) },
  'POST pick-place': async (req, res) => { const dir = await pickFolder('프로젝트를 저장할 곳을 골라 주세요'); if (dir) picked.add(dir); json(res, dir ? { dir, place: pretty(dir) } : {}) },
  'POST reveal': async (req, res, id) => { const dir = projectDir(id), st = await renderState(dir); if (st.state !== 'done') throw fail(404, '완성본이 없습니다'); await run('open', ['-R', path.join(dir, st.file)]); json(res, {}) },
}
const FILES = { // 소스에서 꺼낸 파일
  media: file => [file], thumb: async (file, q) => [await thumb(file, Math.max(0, Number(q.get('t')) || 0), [360, 720].find(h => String(h) === q.get('h')) || 120), 'max-age=3600'],
  peaks: async file => [await peaks(file)], info: async file => [await infoFile(file)],
}

async function route(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`), q = url.searchParams, [, a, b, c] = url.pathname.split('/').map(decodeURIComponent)
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) throw fail(403, '이 컴퓨터에서만 열 수 있습니다')
  const own = [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]
  if (a === 'mcp') { // 다른 웹사이트가 몰래 부르지 못하게 Origin을 본다. AI 프로그램은 Origin을 안 보낸다
    if (req.headers.origin && !own.includes(req.headers.origin)) throw fail(403, '이 컴퓨터의 AI만 쓸 수 있습니다')
    const sid = req.headers['mcp-session-id']
    if (req.method === 'DELETE') { left(sid); tell({ ai: true }); res.writeHead(204); return res.end() }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST, DELETE' }); return res.end() }
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw fail(415, 'application/json만 받습니다')
    const m = await body(req), out = Array.isArray(m) ? (await Promise.all(m.map(x => handle(x, how)))).filter(Boolean) : await handle(m, how)
    const before = connected().join(), id = m?.method === 'initialize' ? newSession(m.params?.clientInfo?.name, !!req.headers['x-cida-bridge']) : sid; seen(id)
    if (m?.method === 'initialize') res.setHeader('Mcp-Session-Id', id); if (connected().join() !== before) tell({ ai: true })
    if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end() }
    return json(res, out)
  }
  if (req.method !== 'GET' && req.headers['x-cida'] !== '1') throw fail(403, 'CIDA 화면에서만 바꿀 수 있습니다')
  if (a === 'api') { const f = SCREEN[`${req.method} ${b}`]; if (!f) throw fail(404, '없는 기능입니다'); return f(req, res, c, q) }
  if (req.method !== 'GET') throw fail(404, '없는 페이지입니다')
  if (a === 'doc') { const { file } = await docFile(projectDir(b), q.get('src') || ''); return q.get('small') ? sendFile(req, res, await thumb(file, 0, 120), 'max-age=3600') : sendFile(req, res, file) }
  if (Object.hasOwn(FILES, a)) return sendFile(req, res, ...await FILES[a](await mediaPath(projectDir(b), q.get('src')), q))
  const file = a === 'fonts' ? path.join(ROOT, 'web', 'fonts', path.basename(b || ''), path.basename(c || '')) : path.join(ROOT, 'web', a || 'index.html')
  if ((a !== 'fonts' && path.dirname(file) !== path.join(ROOT, 'web')) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw fail(404, '없는 페이지입니다')
  return sendFile(req, res, file, a === 'fonts' ? 'max-age=86400' : undefined)
}

http.createServer((req, res) => route(req, res).catch(e => {
  if (!e.status) console.error(e)
  if (res.headersSent) return res.destroy()
  json(res, { error: e.status ? e.message : 'CIDA 서버에서 문제가 생겼습니다' }, e.status || 500)
})).listen(PORT, '127.0.0.1', () => console.log(`CIDA: http://localhost:${PORT}`))
