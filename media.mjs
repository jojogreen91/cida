// 소스 파일에서 꺼내는 것: 썸네일, 파형, 길이. 한 번 만든 것은 .cache에 두고 다시 쓴다.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pipeline } from 'node:stream/promises'
import crypto from 'node:crypto'
import { MEDIA, fail, isImage } from './lib.mjs'
import { ROOT, rev } from './store.mjs'

const run = promisify(execFile), CACHE = path.join(ROOT, '.cache')
const jobs = new Map() // 같은 파일을 동시에 두 번 만들지 않게
async function cached(file, key, ext, make) {
  const { mtimeMs, size } = await fsp.stat(file)
  const out = path.join(CACHE, rev(`${file}|${mtimeMs}|${size}|${key}`) + ext)
  if (fs.existsSync(out)) return out
  if (!jobs.has(out)) jobs.set(out, (async () => {
    await fsp.mkdir(CACHE, { recursive: true })
    const tmp = out + '.tmp' + ext
    await make(tmp); await fsp.rename(tmp, out)
  })().finally(() => jobs.delete(out)))
  await jobs.get(out)
  return out
}
let active = 0; const waiting = []
async function ffmpeg(args, opts) { // 한 번에 4개까지만
  if (active >= 4) await new Promise(r => waiting.push(r))
  active++
  try { return await run('ffmpeg', ['-v', 'error', '-y', ...args], opts) } finally { active--; waiting.shift()?.() }
}
export const thumb = (file, t, h = 120) => cached(file, `thumb${t}-${h}`, '.jpg', out =>
  ffmpeg([...(isImage(file) ? [] : ['-ss', String(t)]), '-i', file, '-frames:v', '1', '-vf', `scale=-2:${h}`, out]))
export const peaks = file => cached(file, 'peaks', '.json', async out => {
  const { stdout } = await ffmpeg(['-i', file, '-ac', '1', '-ar', '4000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 1 << 28 })
  const n = Math.floor(stdout.length / 2), step = 80, list = [] // 초당 50개
  for (let i = 0; i < n; i += step) { let p = 0; for (let j = i; j < Math.min(n, i + step); j++) p = Math.max(p, Math.abs(stdout.readInt16LE(j * 2))); list.push(Math.round(p / 327.68)) }
  await fsp.writeFile(out, JSON.stringify({ perSecond: 50, peaks: list }))
})
export const infoFile = file => cached(file, 'info2', '.json', async out => {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file])
  const j = JSON.parse(stdout), v = j.streams?.find(s => s.width) || {}
  await fsp.writeFile(out, JSON.stringify({ duration: Number(j.format?.duration) || null, width: v.width, height: v.height, sound: !!j.streams?.some(s => s.codec_type === 'audio') }))
})
export const info = async file => JSON.parse(await fsp.readFile(await infoFile(file), 'utf8'))

export const listSources = async dir => (await fsp.readdir(path.join(dir, 'sources')).catch(() => [])).filter(f => !f.startsWith('.') && MEDIA.has(path.extname(f).toLowerCase())).map(f => 'sources/' + f)
const safeName = wanted => path.basename(wanted || '').normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '')
export async function addSource(dir, wanted, stream) {
  const safe = safeName(wanted); if (!MEDIA.has(path.extname(safe).toLowerCase())) throw fail(415, '영상, 음악, 이미지 파일만 넣을 수 있습니다')
  return 'sources/' + await addFile(path.join(dir, 'sources'), safe, stream)
}
export async function addFile(to, name, stream) { // 같은 이름이 있으면 -2, -3을 붙인다. 덮어쓰지 않는다
  const ext = path.extname(name); await fsp.mkdir(to, { recursive: true })
  const tmp = path.join(to, `.${crypto.randomUUID()}.part`)
  try {
    await pipeline(stream, fs.createWriteStream(tmp))
    for (let n = 1; ; n++) { const file = n === 1 ? name : name.slice(0, -ext.length) + `-${n}` + ext; if (fs.existsSync(path.join(to, file))) continue
      try { await fsp.link(tmp, path.join(to, file)) } catch (e) { if (e.code === 'EEXIST') continue; await fsp.rename(tmp, path.join(to, file)) } // link가 안 되는 외장 디스크도 있다
      return file }
  } finally { await fsp.rm(tmp, { force: true }) }
}
