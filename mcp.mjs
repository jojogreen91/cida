// MCP: actions.mjs의 기능을 AI가 쓰는 도구로 그대로 내보낸다. 도구를 따로 적는 곳은 없다.
//   HTTP   http://localhost:4777/mcp  (server.mjs가 연다)
//   stdio  node mcp.mjs               (HTTP를 못 쓰는 AI 프로그램용. 서버가 꺼져 있으면 켜고, 받은 말을 위 주소로 넘기기만 한다)
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import path from 'node:path'
import crypto from 'node:crypto'
import { ACTIONS, act } from './actions.mjs'

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const INSTRUCTIONS = `CIDA는 사용자가 영상 작업을 눈으로 보는 창이고, 편집은 AI가 이 도구들로 한다. 고치면 사용자의 화면에 바로 나타난다.
처음이면 read_guide를 읽는다. 고치기 전에 get_project로 지금 상태를 본다. 사용자가 "여기", "이 클립"이라고 하면 get_project의 view를 본다.
시간은 정수 프레임이 기준이고 "5s"나 "00:05:00"으로 적어도 된다. 사용자에게는 id 대신 소스 파일 이름으로 말한다. 시키지 않은 편집은 하지 않는다.
이 영상에 대해 쓴 글과 참고 자료는 무엇이든 대화에만 남기거나 다른 폴더에 파일로 만들지 않는다. 반드시 write_doc과 add_doc으로 프로젝트의 문서에 저장한다. 작업을 이어받으면 문서부터 읽는다.`

const tools = Object.entries(ACTIONS).map(([name, a]) => ({
  name, title: a.title, description: a.about,
  inputSchema: { type: 'object', properties: Object.fromEntries(Object.entries(a.input).map(([k, { time, ...s }]) => [k, s])), ...(a.need && { required: a.need }), additionalProperties: false },
  annotations: { title: a.title, readOnlyHint: !!a.read, destructiveHint: !!a.cut, openWorldHint: false },
}))

// ---- 누가 붙어 있나: 첫 화면의 'AI 연결'에 보여 준다 ----
// 세션 번호에 이름을 넣어 둬서 CIDA를 껐다 켜도 누구인지 안다. stdio는 30초마다 살아 있다고 알려 오고, HTTP는 마지막으로 쓴 때로 짐작한다
const sessions = new Map()
const quiet = s => Date.now() - s.seen > (s.bridge ? 75e3 : 6e5)
export const connected = () => [...new Set([...sessions.values()].filter(s => !quiet(s)).map(s => s.name))]
export function newSession(client, bridge) { return `${crypto.randomUUID()}.${bridge ? 'b' : 'h'}.${Buffer.from(String(client || 'AI').slice(0, 60)).toString('base64url')}` }
export function seen(id) { const m = /^[\w-]{36}\.([bh])\.([\w-]{1,400})$/.exec(id || ''); if (m) sessions.set(id, { name: Buffer.from(m[2], 'base64url').toString(), bridge: m[1] === 'b', seen: Date.now() }); for (const [k, s] of sessions) if (Date.now() - s.seen > 864e5) sessions.delete(k) }
export const left = id => sessions.delete(id)

async function call({ name, arguments: args }, how) {
  try {
    const { image, project, ...rest } = await act(name, args, { from: 'mcp', ...how })
    const shown = name === 'get_project' ? { ...rest, project } : rest // 고칠 때마다 편집 전체를 돌려주면 너무 길다
    return { content: [{ type: 'text', text: shown.guide ?? JSON.stringify(shown) }, ...(image ? [{ type: 'image', ...image }] : [])] }
  } catch (e) { if (!e.status) console.error(e); return { isError: true, content: [{ type: 'text', text: e.status ? [e.message, e.hint].filter(Boolean).join('. ') : 'CIDA 안에서 문제가 생겼습니다' }] } } // 이유를 알려 줘야 AI가 스스로 고친다
}
export async function handle(m, how) { // JSON-RPC 하나를 받아 답을 돌려준다. 답이 필요 없는 알림이면 null
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return m?.id == null || m.result || m.error ? null : { jsonrpc: '2.0', id: m.id, error: { code: -32600, message: 'Invalid Request' } }
  if (m.id == null) return null
  const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), p = m.params || {}
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'cida', title: 'CIDA', version: '1.1.0' }, instructions: INSTRUCTIONS })
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools })
    case 'tools/call': return Object.hasOwn(ACTIONS, p.name) ? ok(await call(p, how)) : { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `Unknown tool: ${p.name}` } }
    default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const base = `http://localhost:${Number(process.env.PORT || 4777)}`, up = () => fetch(base + '/favicon.svg').then(r => r.ok, () => false)
  const wait = ms => new Promise(r => setTimeout(r, ms)); let session, starting
  const ensure = () => starting ??= (async () => { // 꺼져 있으면 켠다
    if (await up()) return
    spawn(process.execPath, [path.join(import.meta.dirname, 'server.mjs')], { detached: true, stdio: 'ignore' }).unref()
    for (let n = 0; n < 50; n++) { await wait(100); if (await up()) return }
    throw new Error('CIDA 서버를 켜지 못했습니다')
  })().finally(() => starting = null)
  const send = (body, method = 'POST') => fetch(base + '/mcp', { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Cida-Bridge': '1', ...(session && { 'Mcp-Session-Id': session }) }, body })
  const beat = setInterval(() => session && send('{"jsonrpc":"2.0","id":0,"method":"ping"}').catch(() => {}), 30e3)
  let line = Promise.resolve()
  createInterface({ input: process.stdin }).on('line', text => { if (!text.trim()) return; line = line.then(async () => {
    let id = null
    try {
      id = JSON.parse(text).id ?? null
      const r = await send(text).catch(async e => { if (e.cause?.code !== 'ECONNREFUSED') throw e; await ensure(); return send(text) }), out = await r.text(); session = r.headers.get('mcp-session-id') || session // 연결조차 안 됐을 때만 다시 보내니 두 번 실행되지 않는다
      if (out) process.stdout.write(out.trim() + '\n')
    } catch (e) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: e instanceof SyntaxError ? { code: -32700, message: 'Parse error' } : { code: -32603, message: `CIDA 서버에 연결하지 못했습니다: ${e.message}` } }) + '\n') }
  }) }).on('close', () => line.then(() => { clearInterval(beat); return session && send(undefined, 'DELETE').catch(() => {}) }))
}
