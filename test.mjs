// 기능 자동 검사. 임시 폴더와 다른 포트에서 돌아서 진짜 프로젝트는 건드리지 않는다. 실행: node --test test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import { ACTIONS } from './actions.mjs'
import { rateOf, changeFps, shownAt, shownCuts } from './lib.mjs'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cida-test-')), PORT = 4900 + process.pid % 90, BASE = `http://localhost:${PORT}`
const env = { ...process.env, PORT: String(PORT), CIDA_PROJECTS: path.join(TMP, 'projects'), CIDA_RECENT: path.join(TMP, 'recent.json') }
let server, n = 0, P
const raw = (p, o) => fetch(BASE + p, o)
async function mcp(name, args) { const r = await (await raw('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })).json(); if (r.error) throw new Error(r.error.message); if (r.result.isError) throw new Error(r.result.content[0].text); return name === 'read_guide' ? r.result.content[0].text : JSON.parse(r.result.content[0].text) }
async function ui(name, args) { const r = await raw('/api/do/' + name, { method: 'POST', headers: { 'X-Cida': '1' }, body: JSON.stringify(args) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j }
const clip = async id => (await mcp('get_project', { project: P })).project.tracks.flatMap(t => t.items).find(i => i.id === id)
const does = (name, args = {}) => mcp(name, { project: P, ...args })
async function fresh(fps = 24) { P = (await mcp('create_project', { name: `검사 ${++n}`, ratio: '16:9', quality: 720, fps })).id; for (const f of ['a.mp4', 'b.mp4', 'pic.png', 's.wav']) await does('add_source', { file: path.join(TMP, f) }) }

before(async () => {
  const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a])
  ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-pix_fmt', 'yuv420p', path.join(TMP, 'a.mp4')); ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=2', '-pix_fmt', 'yuv420p', path.join(TMP, 'b.mp4'))
  ff('-f', 'lavfi', '-i', 'color=red:s=320x180', '-frames:v', '1', path.join(TMP, 'pic.png')); ff('-f', 'lavfi', '-i', 'sine=f=300:d=10', path.join(TMP, 's.wav'))
  server = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise(r => server.stdout.once('data', r))
})
after(() => { server.kill(); fs.rmSync(TMP, { recursive: true, force: true }) })

test('기능 목록과 MCP 도구가 똑같다', async () => {
  const r = await (await raw('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).json()
  assert.deepEqual(r.result.tools.map(t => t.name), Object.keys(ACTIONS))
  for (const t of r.result.tools) { assert.match(t.name, /^[a-z_]{1,64}$/); assert.ok(t.description && t.title); for (const k of t.inputSchema.required || []) assert.ok(t.inputSchema.properties[k], `${t.name}.${k}`); for (const v of Object.values(t.inputSchema.properties)) assert.ok(v.type && v.description) }
  assert.match(await mcp('read_guide', {}), /get_project/)
})
test('화면이 부르는 기능이 전부 있다', () => {
  for (const f of fs.readdirSync(path.join(import.meta.dirname, 'web')).filter(f => f.endsWith('.js'))) for (const [, name] of fs.readFileSync(path.join(import.meta.dirname, 'web', f), 'utf8').matchAll(/\b(?:act|request)\('(\w+)'/g)) assert.ok(ACTIONS[name], `${f}: ${name}`)
})
test('화면 파일끼리 주고받는 이름이 다 있다', () => {
  const web = path.join(import.meta.dirname, 'web'), files = fs.readdirSync(web).filter(f => f.endsWith('.js')), code = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(web, f), 'utf8')]))
  const gives = f => new Set([...[...code[f].matchAll(/^export \{ (.*?) \}/gm)].flatMap(m => m[1].split(', ')), ...[...code[f].matchAll(/^export (?:async )?(?:const|function) (.*)$/gm)].flatMap(m => [...m[1].matchAll(/(?:^|, )(\w+)(?= = |\()/g)].map(x => x[1]))])
  for (const f of files) for (const [, names, from] of code[f].matchAll(/^import \{ (.*?) \} from '\.\/(.*?)'/gm)) for (const n of names.split(', ')) { assert.ok(gives(from).has(n), `${f}: ${from}에 ${n}이 없다`); assert.ok(code[f].split(n).length > 2, `${f}: ${n}을 안 쓴다`) }
})
test('넣기, 옮기기, 겹침, 빼기, 되돌리기', async () => {
  await fresh(); assert.equal((await does('get_project')).length, 0, '소스를 넣어도 타임라인은 비어 있다')
  const a = (await does('add_clip', { src: 'sources/a.mp4' })).clip, b = (await does('add_clip', { src: 'sources/b.mp4' })).clip
  assert.deepEqual(await clip(a), { id: a, start: 0, end: 96, src: 'sources/a.mp4', in: 0, out: 96 }); assert.equal((await clip(b)).start, 96)
  await assert.rejects(does('move_clip', { clip: b, at: '3s' }), /겹쳐/); await does('move_clip', { clip: b, at: '00:05:00' }); assert.deepEqual([(await clip(b)).start, (await clip(b)).end], [120, 168])
  const c = await does('add_clip', { src: 'sources/pic.png', at: '96' }); assert.equal((await clip(c.clip)).end, 120, '이미지는 다음 클립 앞까지만')
  await does('remove_clip', { clip: a }); assert.equal(await clip(a), undefined); assert.match((await does('undo')).note, /뺐습니다/); assert.ok(await clip(a)); await does('redo'); assert.equal(await clip(a), undefined); await assert.rejects(does('redo'))
  const s = (await does('add_clip', { src: 'sources/s.wav', length: '5s' })).clip; assert.equal((await clip(s)).out, 120); assert.equal(s, 'A1')
  await assert.rejects(does('add_clip', { src: 'sources/s.wav', at: '10s', length: '2s', out: '5s' }), /소리는/); await assert.rejects(does('add_clip', { src: 'sources/b.mp4', at: '20s', length: '9s' }), /모자랍니다/); await assert.rejects(does('add_clip', { src: '../../x.mp4' }), /찾을 수 없습니다/)
})
test('자르기는 붙은 클립을 같이 밀고, 자리 바꾸기는 길이를 맞춘다', async () => {
  await fresh(); const a = (await does('add_clip', { src: 'sources/a.mp4', length: '48' })).clip, b = (await does('add_clip', { src: 'sources/a.mp4', in: '24', length: '48' })).clip
  await does('trim_clip', { clip: a, end: '60' }); assert.deepEqual([(await clip(a)).out, (await clip(b)).start, (await clip(b)).in, (await clip(b)).out], [60, 60, 36, 72])
  await does('trim_clip', { clip: a, start: '12' }); assert.deepEqual([(await clip(a)).start, (await clip(a)).in], [12, 12]); await assert.rejects(does('trim_clip', { clip: a, end: '500' }), /까지만/)
  await does('swap_clips', { a, b }); const x = await clip(a), y = await clip(b); assert.deepEqual([y.start, y.end, x.start, x.end], [12, 60, 60, 96]); assert.equal(x.out - x.in, 36); assert.equal(y.out - y.in, 48)
  await does('set_clip', { clip: x.id, in: '0', out: '72', mute: true }); assert.deepEqual([(await clip(a)).out, (await clip(a)).mute], [72, true]); await does('set_clip', { clip: a, mute: false }); assert.equal('mute' in await clip(a), false)
  const w = (await does('add_clip', { note: '만드는 중', length: '1s' })).clip; await does('replace_clip', { clip: w, src: 'sources/b.mp4' }); assert.deepEqual([(await clip(w)).src, (await clip(w)).out, 'note' in await clip(w)], ['sources/b.mp4', 24, false])
})
test('자막과 스타일', async () => {
  await fresh(); await does('set_style', { name: '가사', look: { font: 'Bebas Neue', fontKo: 'Black Han Sans', size: 90 } }); const t = (await does('add_subtitle', { lines: [{ text: '안녕 HELLO' }], at: '0', end: '2s', style: '가사', look: { color: '#ffd34d', shadow: null } })).clip
  await does('set_subtitle', { clip: t, look: { x: .1, align: 'left' }, reset: ['color'] }); assert.deepEqual((await clip(t)).look, { shadow: null, x: .1, align: 'left' })
  await assert.rejects(does('set_subtitle', { clip: t, look: { font: '검은고딕' } }), /Black Han Sans/); await assert.rejects(does('set_style', { name: '가사', look: { color: 'red' } }), /rrggbb/); await assert.rejects(does('set_style', { name: '가사', look: { box: { nope: 1 } } }), /box/); await assert.rejects(does('remove_style', { name: '가사' }), /쓰고 있어/); await assert.rejects(does('add_subtitle', { lines: [{ text: 'x' }], at: '1s', end: '3s' }), /겹쳐/)
  const { track } = await does('add_track', { type: 'text', name: '제목' }); await does('add_subtitle', { lines: [{ text: 'x' }], at: '1s', end: '3s', track }); await assert.rejects(does('remove_track', { track }), /먼저 빼거나/); await does('set_track', { track, hidden: true })
  await does('set_project', { quality: 1440 }); const p = (await does('get_project')).project; assert.equal(p.width, 2560); assert.equal(p.styles['가사'].size, 180); assert.equal(p.tracks.find(x => x.id === track).items[0].look.size, 160)
})
test('초당 프레임: 같은 순간을 가리키고, 늘 정수다', async () => {
  await fresh(); const a = (await does('add_clip', { src: 'sources/a.mp4' })).clip; await does('set_project', { fps: 29.97 }); assert.deepEqual([(await clip(a)).end, (await clip(a)).out], [120, 120]); await does('set_project', { fps: 24 }); assert.equal((await clip(a)).end, 96)
  for (const fps of [23.976, 25, 30, 50, 59.94, 60]) { const p = { fps: 24, tracks: [{ items: [{ start: 7, end: 31, in: 3, out: 27 }] }] }; changeFps(p, fps); const [i] = p.tracks[0].items; assert.ok([i.start, i.end, i.in, i.out].every(Number.isInteger)); assert.equal(i.out - i.in, i.end - i.start); assert.ok(Math.abs(i.start / rateOf(fps) - 7 / 24) <= .5 / rateOf(fps) + 1e-9) }
})
test('화면과 AI가 동시에 고쳐도 하나도 안 사라진다', async () => {
  await fresh(); await Promise.all(Array.from({ length: 24 }, (_, k) => (k % 2 ? mcp : ui)('add_subtitle', { project: P, lines: [{ text: String(k) }], at: String(k * 10), end: String(k * 10 + 10) }))); const t = (await does('get_project')).project.tracks.find(t => t.type === 'text')
  assert.equal(t.items.length, 24); assert.equal(new Set(t.items.map(i => i.id)).size, 24); for (let k = 0; k < 24; k++) await does('undo'); assert.equal((await does('get_project')).length, 0)
})
test('파일을 직접 고친 것도 되돌릴 수 있고, 깨진 값은 저장되지 않는다', async () => {
  await fresh(); const { dir } = await does('get_project'), f = path.join(dir, 'project.json'), p = JSON.parse(fs.readFileSync(f)); p.tracks[0].items.push({ id: 'V1', start: 0, end: 24, note: '손으로' }); fs.writeFileSync(f, JSON.stringify(p)); assert.ok(await clip('V1')); await does('undo'); assert.equal(await clip('V1'), undefined)
  const before = fs.readFileSync(f, 'utf8'); for (const [name, a] of [['add_clip', { src: 'sources/a.mp4', at: '1.5' }], ['add_clip', { src: 'sources/a.mp4', at: -3 }], ['set_project', { fps: 27 }], ['add_clip', { src: 'sources/a.mp4', what: 1 }], ['move_clip', { clip: 'V9', at: '0' }], ['set_project', { width: 1000 }], ['add_subtitle', { lines: [], at: '0', end: '5' }], ['add_subtitle', { lines: [{ text: 'a' }], at: '5', end: '5' }]]) await assert.rejects(does(name, a), undefined, name); assert.equal(fs.readFileSync(f, 'utf8'), before)
})
test('옛 프로젝트(초, 옛 자막)를 바꿔서 연다', async () => {
  const dir = path.join(TMP, 'projects', '옛날'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: '옛날', width: 1280, height: 720, fps: 24, format: 'h264', tracks: [{ id: 'v', type: 'video', name: '영상', items: [{ id: 'V1', start: 0, end: 2.5, note: 'x' }] }, { id: 't', type: 'text', name: '글자', items: [{ id: 'T1', start: 0, end: 1, lines: [['안녕', 50]], y: .3 }] }] }))
  const { project: p } = await mcp('get_project', { project: '옛날' }); assert.equal(p.tracks[0].items[0].end, 60); assert.deepEqual(p.tracks[1].items[0].lines, [{ text: '안녕', size: 50 }]); assert.equal(fs.readdirSync(path.join(dir, 'history')).length, 1)
})
test('화면이 없으면 화면 조작은 이유를 알려 주고, 있으면 화면에 전해진다', async () => {
  await fresh(); await assert.rejects(does('play'), /열려 있지/)
  const r = await raw('/api/events'), reader = r.body.getReader(), got = (async () => { let s = ''; for (;;) { const { value, done } = await reader.read(); if (done) return; s += Buffer.from(value); for (const [, d] of s.matchAll(/data: (.*)\n\n/g)) { const m = JSON.parse(d); if (m.ask) { await raw('/api/done/' + m.ask.n, { method: 'POST', headers: { 'X-Cida': '1' } }); return m } } } })()
  await does('go_to', { at: '2s' }); assert.deepEqual((await got).ask.args, { at: 48 }); await reader.cancel()
})
test('다른 웹사이트는 못 부른다', async () => {
  const j = { 'Content-Type': 'application/json' }, b = '{"jsonrpc":"2.0","id":1,"method":"ping"}'
  assert.equal((await raw('/mcp', { method: 'POST', headers: { ...j, Origin: 'https://evil.example' }, body: b })).status, 403); assert.equal((await raw('/mcp', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: b })).status, 415); assert.equal((await raw('/api/do/undo', { method: 'POST', body: '{}' })).status, 403); assert.equal((await raw('/mcp')).status, 405); assert.equal((await raw('/../lib.mjs')).status, 404)
})
test('stdio로 붙으면 연결됨으로 보이고, 끊으면 사라진다', async () => {
  const p = spawn(process.execPath, [path.join(import.meta.dirname, 'mcp.mjs')], { env, stdio: ['pipe', 'pipe', 'inherit'] }), ai = async () => (await (await raw('/api/ai')).json()).connected; let out = ''; p.stdout.on('data', d => out += d)
  p.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"claude-code","version":"1"}}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n'); for (let k = 0; k < 50 && out.split('\n').length < 3; k++) await new Promise(r => setTimeout(r, 100))
  const [a, b] = out.trim().split('\n').map(JSON.parse); assert.equal(a.result.protocolVersion, '2025-06-18'); assert.equal(b.result.tools.length, Object.keys(ACTIONS).length); assert.deepEqual(await ai(), ['Claude Code']); p.stdin.end(); await new Promise(r => p.on('close', r)); assert.deepEqual(await ai(), [])
})
test('영상 라인: 추가, 옮기기, 가리기, 끄고 켜기, 순서, 지우기', async () => {
  await fresh(); const low = (await does('add_clip', { src: 'sources/a.mp4', at: '0', length: '80' })).clip, { track } = await does('add_track', { type: 'video', name: '완성본' })
  const see = async f => shownAt((await does('get_project')).project, f)?.id
  await assert.rejects(does('add_clip', { src: 'sources/b.mp4' }), /완성본/)
  const top = (await does('add_clip', { src: 'sources/b.mp4', track, at: '20', length: '20' })).clip, wait = (await does('add_clip', { note: '만드는 중', track, at: '50', length: '10' })).clip
  assert.deepEqual([await see(10), await see(20), await see(39), await see(40), await see(55)], [low, top, top, low, low])
  assert.deepEqual(shownCuts((await does('get_project')).project).map(c => [c.item.id, c.from, c.to]), [[low, 0, 20], [top, 20, 40], [low, 40, 80]])
  await does('set_track', { track, hidden: true }); assert.equal(await see(25), low); await does('set_track', { track, hidden: false }); assert.equal(await see(25), top)
  await does('set_track', { track, position: 2 }); assert.equal(await see(25), low); await assert.rejects(does('set_track', { track, position: 3 }), /1~2/); await does('undo'); assert.equal(await see(25), top)
  await assert.rejects(does('move_clip', { clip: top, track: 'video' }), /겹쳐/); await does('move_clip', { clip: top, track: 'video', at: '100' }); assert.equal((await does('get_project')).project.tracks.find(t => t.id === 'video').items.length, 2)
  await assert.rejects(does('remove_track', { track }), /클립이 1개/); await does('remove_track', { track, clips: true }); await does('undo'); await does('remove_clip', { clip: wait }); await does('remove_track', { track }); await assert.rejects(does('remove_track', { track: 'video' }), /하나뿐/)
})
test('박자: 정하고, 바꾸고, 끈다', async () => {
  await fresh(); const grid = async () => (await does('get_project')).project.grid; assert.equal(await grid(), null)
  await assert.rejects(does('set_project', { meter: '3/4' }), /bpm/); await assert.rejects(does('set_ruler', { unit: 'bar' }), /BPM/)
  await does('set_project', { bpm: 120 }); assert.deepEqual(await grid(), { bpm: 120, meter: '4/4', bar1: 0 }); await does('set_project', { meter: '6/8', bar1: 1.5 }); assert.deepEqual(await grid(), { bpm: 120, meter: '6/8', bar1: 1.5 })
  await does('set_project', { quality: 1080 }); assert.equal((await grid()).bpm, 120); await assert.rejects(does('set_project', { bpm: 5 }), /20~400/); await does('set_project', { bpm: 0 }); assert.equal(await grid(), null)
})
test('렌더링: 모든 검사를 통과한다', { timeout: 120000 }, async () => {
  await fresh(29.97); await does('add_clip', { src: 'sources/a.mp4', in: '1s', length: '1s' }); await does('add_clip', { src: 'sources/pic.png', length: '12' }); await does('add_clip', { src: 'sources/b.mp4', length: '20', out: '40' }); await does('add_clip', { src: 'sources/s.wav', length: '2s' }); await does('add_subtitle', { lines: [{ text: '안녕 HELLO' }], at: '10', end: '40', look: { font: 'Bebas Neue' } })
  await does('start_render'); assert.equal((await does('get_render')).state, 'running'); let st; do { await new Promise(r => setTimeout(r, 400)); st = await does('get_render') } while (['running', 'none'].includes(st.state)); assert.equal(st.state, 'done', st.error); assert.ok(st.checks.length >= 5 && st.checks.every(c => c.ok))
})

test('Codex가 안 깔려 있어도 설정 파일에 등록되고 있던 내용은 그대로다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cida-codex-')), file = path.join(dir, 'config.toml'), go = () => new Promise(r => { const p = spawn(process.execPath, [path.join(import.meta.dirname, 'setup.mjs'), 'codex'], { env: { ...process.env, CODEX_HOME: dir } }); p.on('close', r) })
  const old = 'model = "x"\n\n[mcp_servers.other]\ncommand = "y"'; fs.writeFileSync(file, old)
  assert.equal(await go(), 0); const once = fs.readFileSync(file, 'utf8'); assert.match(once, /model = "x"/); assert.match(once, /\[mcp_servers\.other\]/); assert.match(once, /\[mcp_servers\.cida\]\ncommand = ".+"\nargs = \[".*mcp\.mjs"\]/)
  assert.equal(await go(), 0); assert.equal(fs.readFileSync(file, 'utf8'), once); fs.rmSync(dir, { recursive: true })
})
