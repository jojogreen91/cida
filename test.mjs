// 기능 자동 검사. 임시 폴더와 다른 포트에서 돌아서 진짜 프로젝트는 건드리지 않는다. 실행: node --test test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import { ACTIONS } from './actions.mjs'
import { rateOf, changeFps, levelAt, easing, splitLevels, shownAt, shownCuts, renderSizes, renderPlan } from './lib.mjs'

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
  ff('-f', 'lavfi', '-i', 'color=red:s=320x180', '-frames:v', '1', path.join(TMP, 'pic.png')); ff('-f', 'lavfi', '-i', 'sine=f=300:d=10', path.join(TMP, 's.wav')); ff('-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:a=0.3:seed=7', path.join(TMP, 'noise.wav')) // 되풀이되는 소리는 싱크를 잴 수 없다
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
  const w = (await does('add_clip', { note: '밤바다', length: '1s' })).clip; await does('replace_clip', { clip: w, src: 'sources/b.mp4' }); assert.deepEqual([(await clip(w)).src, (await clip(w)).out, 'note' in await clip(w)], ['sources/b.mp4', 24, false])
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
test('영상 트랙: 추가, 옮기기, 가리기, 끄고 켜기, 순서, 지우기', async () => {
  await fresh(); const low = (await does('add_clip', { src: 'sources/a.mp4', at: '0', length: '80' })).clip, { track } = await does('add_track', { type: 'video', name: '완성본' })
  const see = async f => shownAt((await does('get_project')).project, f)?.id
  await assert.rejects(does('add_clip', { src: 'sources/b.mp4' }), /완성본/)
  const top = (await does('add_clip', { src: 'sources/b.mp4', track, at: '20', length: '20' })).clip, wait = (await does('add_clip', { note: '밤바다', track, at: '50', length: '10' })).clip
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
test('페이드와 곡선: 계산', () => {
  const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`), i = { start: 100, end: 200, volume: { in: 10, inEase: 'linear', out: 20, outEase: 'linear' } }
  assert.equal(levelAt({ start: 0, end: 9 }, 'volume', 3), 1); near(levelAt(i, 'volume', 0), 0); near(levelAt(i, 'volume', 5), .5); assert.equal(levelAt(i, 'volume', 50), 1); near(levelAt(i, 'volume', 90), .5); near(levelAt(i, 'volume', 100), 0)
  near(levelAt({ ...i, light: i.volume }, 'light', 99, 1), 0) // 마지막 프레임은 완전히 어둡다
  near(easing('smooth', .5), .5); assert.ok(easing('slow', .5) < .4 && easing('fast', .5) > .6); near(easing('0,0,1,1', .3), .3); assert.equal(easing('hold', .9), 0); assert.equal(easing('hold', 1), 1)
  const c = { start: 0, end: 100, volume: { points: [{ at: 20, value: 1, ease: 'hold' }, { at: 40, value: .2, ease: 'linear' }, { at: 60, value: .6 }] } }; assert.equal(levelAt(c, 'volume', 0), 1); assert.equal(levelAt(c, 'volume', 39), 1); near(levelAt(c, 'volume', 50), .4); assert.equal(levelAt(c, 'volume', 99), .6)
})
test('나누기: 소리와 영상, 자막을 프레임 단위로', async () => {
  await fresh(); const s = (await does('add_clip', { src: 'sources/s.wav', in: '10', length: '5s' })).clip; await does('set_fade', { clip: s, in: '24', out: '24' })
  const { next } = await does('split_clip', { clip: s, at: '49' }), a = await clip(s), b = await clip(next); assert.equal(next, 'A2'); assert.deepEqual([a.start, a.end, a.in, a.out, a.volume], [0, 49, 10, 59, { in: 24 }]); assert.deepEqual([b.start, b.end, b.in, b.out, b.volume], [49, 120, 59, 130, { out: 24 }])
  for (const at of ['0', '49', '500']) await assert.rejects(does('split_clip', { clip: s, at }), /클립 안/)
  await does('trim_clip', { clip: next, start: '60' }); assert.deepEqual([(await clip(next)).start, (await clip(next)).in], [60, 70]); await assert.rejects(does('trim_clip', { clip: next, start: '40' }), /겹쳐/)
  const v = (await does('add_clip', { src: 'sources/a.mp4', length: '40', out: '80' })).clip, w = (await does('split_clip', { clip: v, at: '15' })).next; assert.deepEqual([(await clip(v)).out, (await clip(w)).in, (await clip(w)).out], [30, 30, 80])
  const t = (await does('add_subtitle', { lines: [{ text: 'x' }], at: '0', end: '20' })).clip, u = (await does('split_clip', { clip: t, at: '5' })).next; assert.deepEqual([(await clip(t)).end, (await clip(u)).start, (await clip(u)).lines], [5, 5, [{ text: 'x' }]])
})
test('나누기: 페이드와 곡선의 모양이 그대로 이어진다', () => {
  const i = { start: 0, end: 200, volume: { in: 40, out: 60, outEase: 'slow', points: [{ at: 50, value: 1 }, { at: 120, value: .3 }] }, light: { in: 30, out: 30 } }
  for (const k of [20, 40, 90, 170]) { const [a, b] = splitLevels(i, k), front = { start: 0, end: k, ...a }, back = { start: k, end: 200, ...b }; for (const [what, tail] of [['volume', 0], ['light', 1]]) for (let f = 0; f < 200; f++) { const got = f < k ? levelAt(front, what, f, tail) : levelAt(back, what, f - k, tail); assert.ok(Math.abs(got - levelAt(i, what, f, tail)) < .002, `${k}에서 나눔, ${what} ${f}프레임`) } }
})
test('페이드와 곡선: 넣고, 바꾸고, 자르고, 없앤다', async () => {
  await fresh(); const a = (await does('add_clip', { src: 'sources/a.mp4' })).clip, s = (await does('add_clip', { src: 'sources/s.wav', length: '5s' })).clip, t = (await does('add_subtitle', { lines: [{ text: 'x' }], at: '0', end: '2s' })).clip
  await does('set_fade', { clip: s, in: '1s', out: '2s', outEase: '0.7,0,0.9,0.4' }); assert.deepEqual((await clip(s)).volume, { in: 24, out: 48, outEase: '0.7,0,0.9,0.4' }); await does('set_fade', { clip: s, in: '0' }); assert.deepEqual((await clip(s)).volume, { out: 48, outEase: '0.7,0,0.9,0.4' }); await does('set_fade', { clip: s, out: '0' }); assert.equal('volume' in await clip(s), false)
  await does('set_fade', { clip: a, in: '12' }); assert.deepEqual([(await clip(a)).light, (await clip(a)).volume], [{ in: 12 }, { in: 12 }]); await does('set_fade', { clip: a, in: '0', target: 'volume' }); assert.deepEqual([(await clip(a)).light, (await clip(a)).volume], [{ in: 12 }, undefined])
  await does('set_curve', { clip: s, target: 'volume', points: [{ at: '2s', value: .3 }, { at: 0, value: 1, ease: 'slow' }] }); assert.deepEqual((await clip(s)).volume, { points: [{ at: 0, value: 1, ease: 'slow' }, { at: 48, value: .3 }] })
  await does('trim_clip', { clip: s, start: '24' }); assert.deepEqual((await clip(s)).volume.points.map(p => p.at), [-24, 24], '앞을 잘라도 점은 보이던 자리에 있다'); await does('trim_clip', { clip: s, start: '0' }); assert.deepEqual((await clip(s)).volume.points.map(p => p.at), [0, 48])
  await does('set_project', { fps: 60 }); assert.equal((await clip(s)).volume.points[1].at, 120); assert.equal((await clip(a)).light.in, 30); await does('set_project', { fps: 24 })
  await does('set_curve', { clip: s, target: 'volume', points: [] }); assert.equal('volume' in await clip(s), false)
  for (const [name, x, why] of [['set_fade', { clip: t, in: '5', target: 'volume' }, /자막/], ['set_curve', { clip: t, target: 'volume', points: [] }, /자막/], ['set_fade', { clip: s, in: '5', target: 'light' }, /volume만/], ['set_fade', { clip: s, in: '9s' }, /긴 페이드/], ['set_fade', { clip: s, in: '5', inEase: 'bouncy' }, /linear/], ['set_fade', { clip: s, outEase: 'slow' }, /길이를 먼저/], ['set_curve', { clip: s, target: 'light', points: [] }, /volume만/], ['set_curve', { clip: s, target: 'volume', points: [{ at: 0, value: 2 }] }, /0~1/], ['set_curve', { clip: s, target: 'volume', points: [{ at: 3, value: 1 }, { at: 3, value: 0 }] }, /겹치지/], ['set_curve', { clip: s, target: 'volume', points: [{ at: 0, value: 1, size: 1 }] }, /size/]]) await assert.rejects(does(name, x), why)
})
test('자막 페이드: 렌더링한 글자의 진하기가 계산과 같다', { timeout: 120000 }, async () => {
  const black = path.join(TMP, 'black.mp4'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=24:d=2', '-pix_fmt', 'yuv420p', black])
  await fresh(); await does('add_source', { file: black }); for (const [i, o] of [[0, 20], [20, 48]]) await does('add_clip', { src: 'sources/black.mp4', in: String(i), out: String(o) }) // 자막이 컷을 넘어간다
  const box = { color: '#ffffff', x: .3, y: .1, radius: 0 }, t = (await does('add_subtitle', { lines: [{ text: 'x' }], at: '5', end: '40', look: { color: '#ffffff', shadow: null, x: .5, y: .5, box } })).clip; await does('set_fade', { clip: t, in: '6', out: '1s' }); assert.deepEqual((await clip(t)).light, { in: 6, out: 24 }); assert.equal('volume' in await clip(t), false)
  await does('start_render'); let st; do { await new Promise(r => setTimeout(r, 300)); st = await does('get_render') } while (['running', 'none'].includes(st.state)); assert.equal(st.state, 'done', st.error)
  const T = await clip(t), pix = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join((await does('get_project')).dir, st.file), '-vf', 'crop=2:2:640:360', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], { maxBuffer: 1e8 }); assert.equal(pix.length, 48 * 6)
  for (let f = 0; f < 48; f++) { const y = (pix[f * 6] - 16) / 219, want = f >= 5 && f < 40 ? levelAt(T, 'light', f - 5, 1) : 0; assert.ok(Math.abs(y - want) < .03, `${f}프레임 진하기 ${y} != ${want}`) }
})
test('페이드와 곡선: 렌더링한 소리와 밝기가 계산과 같다', { timeout: 120000 }, async () => {
  const white = path.join(TMP, 'white.mp4'), tone = path.join(TMP, 'noise8.wav'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=white:s=640x360:r=24:d=4', '-pix_fmt', 'yuv420p', white]); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=4:c=white:a=0.3:seed=3:r=48000', tone])
  await fresh(); for (const file of [white, tone]) await does('add_source', { file }); const v = (await does('add_clip', { src: 'sources/white.mp4' })).clip, s = (await does('add_clip', { src: 'sources/noise8.wav' })).clip
  await does('set_fade', { clip: v, in: '1s', out: '1s', outEase: 'slow' }); await does('set_curve', { clip: v, target: 'light', points: [{ at: 36, value: 1 }, { at: 48, value: .4 }, { at: 60, value: 1 }] }); await does('set_fade', { clip: s, in: '1s', inEase: 'linear', out: '1s' }); await does('set_curve', { clip: s, target: 'volume', points: [{ at: 40, value: 1, ease: 'hold' }, { at: 56, value: .25 }] })
  await does('start_render'); let st; do { await new Promise(r => setTimeout(r, 300)); st = await does('get_render') } while (['running', 'none'].includes(st.state)); assert.equal(st.state, 'done', st.error)
  const file = path.join((await does('get_project')).dir, st.file), pix = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'crop=2:2:600:300', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'], { maxBuffer: 1e8 }), V = await clip(v), A = await clip(s); assert.equal(pix.length, 96 * 6)
  for (let f = 0; f < 96; f++) { const y = (pix[f * 6] - 16) / 219; assert.ok(Math.abs(y - levelAt(V, 'light', f, 1)) < .02, `${f}프레임 밝기 ${y} != ${levelAt(V, 'light', f, 1)}`) }
  const pcm = f => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1e9 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }, got = pcm(file), src = pcm(tone), loud = (x, f) => Math.sqrt(x.slice(f * 2000, f * 2000 + 2000).reduce((a, b) => a + b * b, 0) / 2000)
  for (let f = 1; f < 95; f++) assert.ok(Math.abs(loud(got, f) / loud(src, f) - levelAt(A, 'volume', f + .5)) < .06, `${f}프레임 소리 ${loud(got, f) / loud(src, f)} != ${levelAt(A, 'volume', f + .5)}`)
})
test('렌더링: 모든 검사를 통과한다', { timeout: 120000 }, async () => {
  await fresh(29.97); await does('add_clip', { src: 'sources/a.mp4', in: '1s', length: '1s' }); await does('add_clip', { src: 'sources/pic.png', length: '12' }); await does('add_clip', { src: 'sources/b.mp4', length: '20', out: '40' }); await does('add_clip', { src: 'sources/s.wav', length: '2s' }); await does('add_subtitle', { lines: [{ text: '안녕 HELLO' }], at: '10', end: '40', look: { font: 'Bebas Neue' } })
  await does('start_render'); assert.equal((await does('get_render')).state, 'running'); let st; do { await new Promise(r => setTimeout(r, 400)); st = await does('get_render') } while (['running', 'none'].includes(st.state)); assert.equal(st.state, 'done', st.error); assert.ok(st.checks.length >= 5 && st.checks.every(c => c.ok))
})
test('렌더링 크기: 비율은 그대로고 늘 짝수다', () => {
  const of = (width, height) => renderSizes({ width, height }).map(x => [x[0], x[2], x[3]])
  assert.deepEqual(of(1920, 1080), [[720, 1280, 720], [1080, 1920, 1080], [1440, 2560, 1440], [2160, 3840, 2160]]); assert.deepEqual(of(1080, 1920)[3], [2160, 2160, 3840]); assert.deepEqual(of(1920, 804)[0], [720, 1280, 536])
  const odd = of(1000, 1000); assert.deepEqual(odd.find(x => x[0] === null), [null, 1000, 1000]); assert.ok(of(1998, 1080).flatMap(x => x.slice(1)).every(n => n % 2 === 0))
})
test('파일 형식은 프로젝트가 아니라 렌더링할 때 정한다', async () => {
  await fresh(); assert.equal('format' in (await does('get_project')).project, false); await assert.rejects(does('set_project', { format: 'h265' }), /format/)
  await assert.rejects(does('start_render'), /영상이 없습니다/); const wait = (await does('add_clip', { note: '밤바다', length: '2s' })).clip; await assert.rejects(does('start_render'), /밤바다/); assert.match((await does('plan_render')).blocked, /밤바다/)
  const { track } = await does('add_track', { type: 'video', name: '콘티' }); await does('set_track', { track, position: 2 }); await does('add_clip', { src: 'sources/pic.png', track, at: '0', length: '3s' })
  const r = await does('plan_render', { quality: 2160 }); assert.equal(r.blocked, null); assert.match(r.fills.join(), /아래 트랙의 장면으로 채웁니다: 밤바다/); assert.deepEqual(r.settings, { width: 3840, height: 2160, fps: 24, format: 'h264' }); assert.equal(r.seconds, 3); assert.ok(r.bytes > 0 && r.upto); assert.ok(wait)
  await assert.rejects(does('plan_render', { format: 'gif' }), /h264/); await assert.rejects(does('start_render', { quality: 999 }), /720/)
  const file = path.join(TMP, 'projects', '옛날', 'project.json'); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), format: 'prores' })); assert.equal((await mcp('plan_render', { project: '옛날' })).settings.format, 'prores', '옛 프로젝트에 적힌 형식')
})
test('비어 있는 곳을 센다', () => { const c = (id, start, end) => ({ id, start, end, src: 'sources/a.png' }), p = { fps: 24, tracks: [{ type: 'video', items: [c('a', 0, 24), c('b', 48, 72)] }, { type: 'text', items: [{ id: 't', start: 0, end: 96, lines: [{ text: 'x' }] }] }] }; assert.deepEqual(renderPlan(p).fills, ['중간에 비어 있는 1.0초는 검은 화면입니다', '마지막 1.0초는 검은 화면입니다']) })
test('세 형식과 다른 크기로 렌더링한다. 자막 자리는 같고 프로젝트는 그대로다', { timeout: 180000 }, async () => {
  const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f])).streams, gray = (f, w = 320, h = 180) => execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', f, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'])
  const shots = await Promise.all([['h264', undefined, 1280, 720, 'h264', 'yuv420p'], ['h264', 1080, 1920, 1080, 'h264', 'yuv420p'], ['h265', 1080, 1920, 1080, 'hevc', 'yuv420p10le'], ['prores', undefined, 1280, 720, 'prores', 'yuv422p10le']].map(async ([format, quality, w, h, codec, pix], k) => {
    const project = (await mcp('create_project', { name: `형식 ${k}`, ratio: '16:9', quality: 720, fps: 24 })).id, go = (name, a = {}) => mcp(name, { project, ...a }); for (const f of ['pic.png', 'noise.wav']) await go('add_source', { file: path.join(TMP, f) })
    await go('add_clip', { src: 'sources/pic.png', length: '1s' }); await go('add_clip', { src: 'sources/noise.wav', length: '1s' }); await go('add_subtitle', { lines: [{ text: '자막 자리' }], at: '0', end: '1s', look: { size: 120, x: .3, y: .4 } }); const before = JSON.stringify((await go('get_project')).project)
    assert.deepEqual((await go('start_render', { format, quality })).settings, { width: w, height: h, fps: 24, format }); let st; do { await new Promise(r => setTimeout(r, 300)); st = await go('get_render') } while (st.state === 'running'); assert.equal(st.state, 'done', st.error)
    const dir = (await go('get_project')).dir, file = path.join(dir, st.file), [v, a] = probe(file); assert.deepEqual([v.width, v.height, v.codec_name, v.pix_fmt, v.r_frame_rate, v.nb_frames], [w, h, codec, pix, '24/1', '24']); assert.ok(a); assert.ok(st.fresh); assert.deepEqual(st.settings, { width: w, height: h, fps: 24, format })
    assert.equal(!!st.view, format !== 'h264'); if (st.view) assert.equal(probe(path.join(dir, st.view))[0].codec_name, 'h264'); assert.equal(JSON.stringify((await go('get_project')).project), before)
    const again = await go('plan_render'); assert.equal(again.settings.format, format, '지난번에 고른 형식'); assert.equal(again.settings.width, 1280, '크기는 프로젝트대로'); assert.equal(again.upto, false); return gray(file)
  }))
  for (const s of shots.slice(1)) { let d = 0; s.forEach((x, i) => d += Math.abs(x - shots[0][i])); assert.ok(d / s.length < 1.5, `자막 자리가 다르다: ${d / s.length}`) }; assert.ok(new Set(shots[0]).size > 20, '자막이 보인다')
})

test('문서: 쓰고, 읽고, 고치고, 옮기고, 지운다. 앞의 것은 남는다', async () => {
  await fresh(); const { dir } = await does('get_project'), old = () => fs.readdirSync(path.join(dir, 'history', 'docs')), names = async () => (await does('list_docs')).docs.map(d => d.doc)
  assert.deepEqual(await names(), []); await does('write_doc', { doc: '메모/할 일', text: '- [ ] 하나' }); await does('write_doc', { doc: 'docs/컨셉.md', text: '# 컨셉\n\n밤바다. 비용은 $& 원' })
  assert.equal(fs.readFileSync(path.join(dir, 'docs', '컨셉.md'), 'utf8'), '# 컨셉\n\n밤바다. 비용은 $& 원\n'); assert.deepEqual(await names(), ['컨셉.md', '메모/할 일.md']); assert.deepEqual((await does('get_project')).docs, await names())
  await assert.rejects(does('write_doc', { doc: '컨셉.md', text: 'x' }), /edit_doc/); await does('edit_doc', { doc: '컨셉', find: '밤바다', replace: "낮바다 $' $1" }); await does('edit_doc', { doc: '컨셉.md', append: '끝' }); assert.equal((await does('read_doc', { doc: '컨셉.md' })).text, "# 컨셉\n\n낮바다 $' $1. 비용은 $& 원\n\n끝\n")
  await assert.rejects(does('edit_doc', { doc: '컨셉.md', find: '없는 글', replace: 'x' }), /없습니다/); await assert.rejects(does('edit_doc', { doc: '컨셉.md', find: '$', replace: 'x' }), /곳에/); await assert.rejects(does('edit_doc', { doc: '컨셉.md', find: '끝' }), /replace/); assert.equal(old().length, 2)
  await does('write_doc', { doc: '컨셉.md', text: '새로', overwrite: true }); assert.equal(old().length, 3); await does('move_doc', { doc: '메모/할 일.md', to: '할 일' }); assert.deepEqual(await names(), ['컨셉.md', '할 일.md']); assert.equal(fs.existsSync(path.join(dir, 'docs', '메모')), false, '빈 폴더는 치운다'); await assert.rejects(does('move_doc', { doc: '할 일.md', to: '컨셉.md' }), /이미/)
  const { kept } = await does('remove_doc', { doc: '컨셉.md' }); assert.deepEqual(await names(), ['할 일.md']); assert.equal((await does('add_doc', { file: kept, name: '컨셉.md' })).doc, '컨셉.md'); assert.equal((await does('read_doc', { doc: '컨셉.md' })).text, '새로\n')
})
test('문서: 자료를 넣고, 문서 폴더 밖은 건드리지 못한다', async () => {
  await fresh(); const { dir } = await does('get_project'), file = path.join(TMP, 'pic.png'); assert.equal((await does('add_doc', { file, name: '색감' })).doc, '색감.png'); assert.equal((await does('add_doc', { file, name: '색감.png' })).doc, '색감-2.png'); assert.equal((await does('read_doc', { doc: '색감.png' })).kind, 'image')
  assert.deepEqual((await does('list_sources')).sources.length, 4, '자료는 소스가 아니다'); const get = src => raw(`/doc/${P}?src=${encodeURIComponent(src)}`); assert.equal((await get('색감.png')).headers.get('content-type'), 'image/png'); assert.equal((await raw(`/doc/${P}?small=1&src=${encodeURIComponent('색감.png')}`)).status, 200)
  for (const doc of ['../project.json', '기획/../../project.json', '', '가/나/다.md', '기획/.숨김.md', '/etc/passwd', '..', '기획/<b>.md']) await assert.rejects(does('write_doc', { doc, text: 'x' }), undefined, doc)
  fs.symlinkSync(path.join(dir, 'project.json'), path.join(dir, 'docs', '몰래.md')); for (const src of ['../project.json', '몰래.md', '없는 것.md', '']) assert.ok([400, 404].includes((await get(src)).status), src); await assert.rejects(does('read_doc', { doc: '몰래.md' }), /없습니다/)
  await assert.rejects(does('add_doc', { file: path.join(dir, 'project.json') }), /전체 경로/); await assert.rejects(does('write_doc', { doc: '빈.md', text: ' ' }), /빈 문서/)
  assert.equal((await does('add_doc', { file, folder: '그림', name: '색감' })).doc, '그림/색감.png'); fs.writeFileSync(path.join(dir, 'docs', '손으로.md'), '직접 넣은 것'); assert.equal((await does('list_docs')).docs[0].doc, '손으로.md', '글이 먼저, 폴더는 뒤에'); assert.equal((await does('read_doc', { doc: '손으로.md' })).text, '직접 넣은 것')
})
test('문서가 바뀌면 화면에 알린다', async () => {
  await fresh(); const r = await raw('/api/events'), reader = r.body.getReader(), got = (async () => { let s = ''; for (;;) { const { value, done } = await reader.read(); if (done) return; s += Buffer.from(value); if (s.includes(`{"id":"${P}","docs":true}`)) return true } })()
  await does('write_doc', { doc: '컨셉.md', text: 'x' }); assert.ok(await Promise.race([got, new Promise(r => setTimeout(r, 4000))])); await reader.cancel()
})
test('Codex가 안 깔려 있어도 설정 파일에 등록되고 있던 내용은 그대로다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cida-codex-')), file = path.join(dir, 'config.toml'), go = () => new Promise(r => { const p = spawn(process.execPath, [path.join(import.meta.dirname, 'setup.mjs'), 'codex'], { env: { ...process.env, CODEX_HOME: dir } }); p.on('close', r) })
  const old = 'model = "x"\n\n[mcp_servers.other]\ncommand = "y"'; fs.writeFileSync(file, old)
  assert.equal(await go(), 0); const once = fs.readFileSync(file, 'utf8'); assert.match(once, /model = "x"/); assert.match(once, /\[mcp_servers\.other\]/); assert.match(once, /\[mcp_servers\.cida\]\ncommand = ".+"\nargs = \[".*mcp\.mjs"\]/)
  assert.equal(await go(), 0); assert.equal(fs.readFileSync(file, 'utf8'), once); fs.rmSync(dir, { recursive: true })
})
