// AI 프로그램에 CIDA의 MCP를 등록한다. 첫 화면의 'AI 연결' 창과 명령이 같이 쓴다.
//   node setup.mjs            지금 상태 보기
//   node setup.mjs claude     Claude Code에 등록 (codex, gemini, all도 된다)
// 각 프로그램의 공식 등록 명령을 부른다. Codex는 명령이 없어도(앱만 쓰거나 아직 안 깔았어도) 설정 파일 끝에 덧붙여 등록한다. 사용자가 시켰을 때만 한다.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile), HOME = os.homedir(), ME = path.join(import.meta.dirname, 'mcp.mjs')
const json = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} } }, text = file => { try { return fs.readFileSync(file, 'utf8') } catch { return '' } }
const codexFile = () => path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'config.toml') // Codex의 터미널용, 앱, 편집기 확장이 같이 읽는다
const APPS = [ // clients: MCP로 붙을 때 스스로 대는 이름, common: 이 컴퓨터에서 못 찾아도 화면에 보여 준다
  { id: 'claude', name: 'Claude Code', common: true, clients: /^claude-code/i, added: () => json(process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(HOME, '.claude.json')).mcpServers?.cida, add: ['mcp', 'add', '--scope', 'user', 'cida', '--', 'node', ME] },
  { id: 'codex', name: 'Codex', common: true, clients: /codex/i, added: () => /^\s*\[mcp_servers\.("?)cida\1\]/m.test(text(codexFile())), add: ['mcp', 'add', 'cida', '--', 'node', ME], write: writeCodex },
  { id: 'gemini', name: 'Gemini CLI', clients: /gemini/i, added: () => json(path.join(HOME, '.gemini', 'settings.json')).mcpServers?.cida, add: ['mcp', 'add', '--scope', 'user', 'cida', 'node', ME] },
]
const DIRS = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.local/bin'), path.join(HOME, '.npm-global/bin')].filter(Boolean)
const find = bin => DIRS.map(d => path.join(d, bin)).find(f => { try { fs.accessSync(f, fs.constants.X_OK); return true } catch { return false } })
function writeCodex() { // 있던 내용은 그대로 두고 끝에만 덧붙인다. 고치기 전 것은 옆에 남긴다
  const file = codexFile(), old = text(file)
  if (/^\s*mcp_servers\s*[=.]/m.test(old) || /^\s*\[mcp_servers\]/m.test(old)) throw Object.assign(new Error('Codex 설정 파일의 형식이 달라 자동으로 등록하지 못했습니다. 명령 복사를 써 주세요'), { status: 409 })
  fs.mkdirSync(path.dirname(file), { recursive: true }); if (old) fs.copyFileSync(file, file + '.before-cida')
  fs.appendFileSync(file, `${old && !old.endsWith('\n') ? '\n' : ''}${old ? '\n' : ''}[mcp_servers.cida]\ncommand = ${JSON.stringify(find('node') || process.execPath)}\nargs = [${JSON.stringify(ME)}]\n`)
}
export const nameOf = client => APPS.find(a => a.clients.test(client))?.name || client
export const apps = () => APPS.map(a => ({ id: a.id, name: a.name, installed: !!find(a.id), can: !!(find(a.id) || a.write), added: !!a.added(), common: a.common, command: `${a.id} ${a.add.map(x => /[^\w./-]/.test(x) || x === ME ? `"${x}"` : x).join(' ')}` }))
export const invite = `CIDA라는 영상 작업 프로그램의 MCP 서버를 연결해 주세요. 이름은 cida이고, 실행 명령은 node "${ME}" 입니다. HTTP로 붙는 게 편하면 주소는 http://localhost:${process.env.PORT || 4777}/mcp 입니다. 연결한 뒤에는 read_guide 도구를 먼저 읽어 주세요.`
export async function connect(id) {
  const a = APPS.find(a => a.id === id), bin = a && find(id); if (!bin && !a?.write) throw Object.assign(new Error(`${a?.name || id}가 이 컴퓨터에 없습니다`), { status: 404 })
  if (!a.added() && !bin) a.write()
  else if (!a.added()) await run(bin, a.add, { timeout: 30000, env: { ...process.env, PATH: DIRS.join(path.delimiter) } }).catch(e => { throw Object.assign(new Error(`${a.name}에 등록하지 못했습니다: ${(e.stderr || e.message).trim().split('\n').at(-1)}`), { status: 500 }) })
  return { name: a.name, installed: !!bin }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const want = process.argv[2]
  for (const a of apps()) {
    if (want === a.id || (want === 'all' && a.installed)) { try { await connect(a.id); console.log(`${a.name}: 등록했습니다. 새 대화부터 쓸 수 있습니다`) } catch (e) { console.error(e.message); process.exitCode = 1 } }
    else if (!want) console.log(`${a.name}: ${a.added ? '등록돼 있습니다' : a.installed ? `아직 등록되지 않았습니다. 등록하려면 node setup.mjs ${a.id}` : '설치돼 있지 않습니다'}`)
  }
  if (!want) console.log(`\n다른 AI에게는 이렇게 말해 주세요:\n${invite}`)
}
