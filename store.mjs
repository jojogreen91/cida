// 프로젝트 저장소: 프로젝트를 찾고, 읽고, 검사해서 저장하고, 되돌린다. project.json을 쓰는 곳은 여기뿐이다.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fail, sourcePath, checkProject, toFrames, toLooks, rateOf } from './lib.mjs'

export const ROOT = import.meta.dirname
export const PROJECTS = path.resolve(process.env.CIDA_PROJECTS || path.join(os.homedir(), 'cida-projects')) // 기본 저장 폴더
const RECENT = process.env.CIDA_RECENT || path.join(ROOT, 'recent.json') // 최근에 연 프로젝트 [{dir, opened}]
fs.mkdirSync(PROJECTS, { recursive: true })

export const rev = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)
export const pretty = dir => dir.startsWith(os.homedir() + path.sep) ? '~' + dir.slice(os.homedir().length) : dir
export async function writeFile(file, text) { const tmp = `${file}.${crypto.randomUUID().slice(0, 8)}.tmp`; await fsp.writeFile(tmp, text); await fsp.rename(tmp, file) } // 쓰다 만 파일이 보이지 않게
const pack = project => JSON.stringify(project, null, 1) + '\n'

// ---- 찾기: 기본 폴더 안의 것과, 다른 곳에서 연 적이 있는 것 ----
export const hasProject = dir => fs.existsSync(path.join(dir, 'project.json'))
export const idOf = dir => rev(dir)
export const recent = () => { try { return JSON.parse(fs.readFileSync(RECENT, 'utf8')) } catch { return [] } }
export function allDirs() {
  const inside = fs.readdirSync(PROJECTS, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => path.join(PROJECTS, d.name))
  return [...new Set([...recent().map(x => x.dir), ...inside])].filter(hasProject)
}
export function projectDir(which) { // id나 이름. 비우면 마지막으로 연 프로젝트
  const dirs = allDirs(); if (!which) { if (!dirs.length) throw fail(404, '프로젝트가 없습니다. 먼저 만들어 주세요'); const last = recent().find(x => dirs.includes(x.dir)); if (!last) throw fail(400, '어느 프로젝트인지 알려 주세요'); return last.dir }
  const byId = dirs.find(d => idOf(d) === which); if (byId) return byId
  const named = dirs.filter(d => path.basename(d).normalize() === String(which).normalize())
  if (named.length > 1) throw fail(409, `이름이 같은 프로젝트가 여러 개입니다. id로 골라 주세요: ${named.map(d => `${idOf(d)} (${pretty(d)})`).join(', ')}`)
  if (!named.length) throw fail(404, '프로젝트를 찾을 수 없습니다. 폴더를 옮겼으면 폴더 열기로 다시 열어 주세요')
  return named[0]
}
const remembered = new Set()
export const onRemember = fn => remembered.add(fn)
export function remember(dir) { const list = [{ dir, opened: new Date().toISOString() }, ...recent().filter(x => x.dir !== dir)].slice(0, 50); fs.writeFileSync(RECENT + '.tmp', JSON.stringify(list, null, 1)); fs.renameSync(RECENT + '.tmp', RECENT); remembered.forEach(fn => fn(dir)) }
function cover(dir) { // 첫 화면에 보일 그림: 첫 컷의 가운데
  try { const p = JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8')); toFrames(p); const i = p.tracks.filter(t => t.type === 'video').flatMap(t => t.items).find(i => i.src); return i ? { src: i.src, t: Math.round(((i.in || 0) + (i.out ?? 0)) / 2 / rateOf(p.fps) * 100) / 100 } : null } catch { return null }
}
export function listProjects() {
  const opened = new Map(recent().map(x => [x.dir, x.opened]))
  return allDirs().map(dir => ({ id: idOf(dir), cover: cover(dir), name: path.basename(dir), dir, place: path.dirname(dir) === PROJECTS ? '' : pretty(path.dirname(dir)), when: opened.get(dir) || fs.statSync(path.join(dir, 'project.json')).mtime.toISOString() })).sort((a, b) => a.when < b.when ? 1 : -1)
}

// ---- 한 프로젝트를 고치는 일은 한 번에 하나씩 ----
const lines = new Map()
export function alone(dir, job) { const p = (lines.get(dir) || Promise.resolve()).then(job); lines.set(dir, p.catch(() => {})); return p }

// ---- 읽기와 저장 ----
const known = new Map() // dir -> 마지막으로 본 project.json. 파일을 직접 고친 것도 되돌릴 수 있게
const undone = new Map() // dir -> { undo: [{ text, note }], redo: [...] }
const stacks = dir => { if (!undone.has(dir)) undone.set(dir, { undo: [], redo: [] }); return undone.get(dir) }
const push = (list, entry) => { list.push(entry); if (list.length > 100) list.shift() }
async function keep(dir, text, tail = '') { const hist = path.join(dir, 'history'); await fsp.mkdir(hist, { recursive: true }); await fsp.writeFile(path.join(hist, new Date().toISOString().replace(/[:.]/g, '-') + tail + '.json'), text) }
export async function read(dir) {
  const file = path.join(dir, 'project.json'); let text = await fsp.readFile(file, 'utf8'), project
  try { project = JSON.parse(text) } catch { throw fail(422, 'project.json 모양이 깨져 있습니다. history 폴더에 고치기 전 것이 있습니다') }
  if ([toFrames(project), toLooks(project)].some(Boolean)) { await keep(dir, text, '-old'); text = pack(project); await writeFile(file, text) } // 옛 구조(초, 옛 자막)는 원래 것을 history에 두고 바꿔 저장한다
  const last = known.get(dir); if (last != null && last !== text) { const s = stacks(dir); push(s.undo, { text: last, note: '파일에서 직접 고친 것' }); s.redo = [] }
  known.set(dir, text); return { text, project, rev: rev(text) }
}
async function write(dir, before, project) {
  const text = pack(project); if (text === before) return { text, changed: false }
  await keep(dir, before); await writeFile(path.join(dir, 'project.json'), text); known.set(dir, text); return { text, changed: true }
}
export async function edit(dir, change) { // change(project)가 고치고 { note }를 돌려준다. 검사를 통과해야 저장된다
  const { text: before, project } = await read(dir), result = await change(project) || {}
  checkProject(project, JSON.parse(before))
  const { text, changed } = await write(dir, before, project)
  if (changed) { const s = stacks(dir); push(s.undo, { text: before, note: result.note || '' }); s.redo = [] }
  return { ...result, changed, project, rev: rev(text) }
}
export async function step(dir, back) { // 되돌리기와 다시 하기
  const { text: before } = await read(dir), s = stacks(dir), from = back ? s.undo : s.redo, to = back ? s.redo : s.undo, last = from.at(-1)
  if (!last) throw fail(409, back ? '더 되돌릴 것이 없습니다' : '다시 실행할 것이 없습니다')
  const project = JSON.parse(last.text); checkProject(project, project); await write(dir, before, project); from.pop(); push(to, { text: before, note: last.note })
  return { note: (back ? '되돌렸습니다' : '다시 실행했습니다') + (last.note ? `: ${last.note}` : ''), changed: true, project, rev: rev(last.text) }
}
export const mediaPath = (dir, src) => sourcePath(dir, src, async () => JSON.parse(await fsp.readFile(path.join(dir, 'project.json'), 'utf8')).roots)
