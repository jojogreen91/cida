// 렌더러: project.json을 완성 영상 하나로 만들고, 결과를 스스로 검사한다.
// 실행: node render.mjs <프로젝트 폴더> [h264|h265|prores] [가로x세로]   안 적으면 h264, 프로젝트 크기. 진행 상황과 검사 결과: <프로젝트>/render.json
//
// 원리
// 1. 프로젝트의 시간은 전부 정수 프레임이라 그대로 쓴다. 초로 바꾸는 것은 원본 파일에서 꺼낼 때뿐이다.
// 2. 컷마다 원본을 풀어 규격(크기, 프레임, 색)에 맞춘 뒤, 압축하지 않은 채로 인코더 하나에 흘려보낸다. 손실 압축은 마지막 한 번뿐이다.
// 3. 소리는 48kHz 32비트로 섞고, 0dB를 넘을 때만 눌러 준다. 안 넘으면 그대로 둔다.
// 4. 다 만든 파일을 처음부터 끝까지 다시 풀어서 프레임 수, 컷마다 첫/가운데/끝 장면, 소리 싱크를 보낸 것과 비교한다.
//    그리고 컷마다 원본 소스를 따로 열어 완성본의 장면, 색과 직접 비교한다. 전부 통과해야 완성본이 된다.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { FPS, FORMATS, levelAt, checkLevels, shownCuts, renderPlan, checkSettings, checkFrames, checkTexts, toFrames, toLooks, rateOf, sourcePath, isImage } from './lib.mjs'

const run = promisify(execFile)
const dir = path.resolve(process.argv[2] || ''), wants = { format: process.argv[3], size: /^(\d+)x(\d+)$/.exec(process.argv[4] || '') } // 형식과 크기는 이번 파일에만 쓴다
const RATE = 48000
const CODECS = {
  h264: { ext: '.mp4', pix: 'yuv420p', name: 'h264', video: ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high'], audio: ['-c:a', 'aac', '-b:a', '320k'], more: ['-movflags', '+faststart'] },
  h265: { ext: '.mp4', pix: 'yuv420p10le', name: 'hevc', video: ['-c:v', 'libx265', '-preset', 'medium', '-crf', '17', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'], audio: ['-c:a', 'aac', '-b:a', '320k'], more: ['-movflags', '+faststart'] },
  prores: { ext: '.mov', pix: 'yuv422p10le', name: 'prores', video: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0'], audio: ['-c:a', 'pcm_s24le'], more: [] },
}
const COLOR = 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709'

// ---- 진행 상황 ----
const stateFile = path.join(dir, 'render.json')
let state = { state: 'running', pid: process.pid, percent: 0, step: '준비하는 중', started: new Date().toISOString() }, last = 0
function report(patch, force = false) {
  state = { ...state, ...patch }
  if (!force && Date.now() - last < 700) return
  last = Date.now(); fs.writeFileSync(stateFile + '.tmp', JSON.stringify(state, null, 1)); fs.renameSync(stateFile + '.tmp', stateFile)
}

// ---- 프로세스 ----
const children = new Set()
function start(cmd, args, stdio) {
  const p = spawn(cmd, args, { stdio }); let err = ''
  children.add(p); p.stderr?.on('data', d => { err = (err + d).slice(-4000) })
  p.done = new Promise((ok, no) => { p.on('error', no); p.on('close', code => { children.delete(p); code === 0 ? ok() : no(new Error(`${path.basename(cmd)}: ${err.trim().split('\n').slice(-3).join(' ') || code}`)) }) })
  p.done.catch(() => {}); return p
}
const ffmpeg = (args, stdio) => start('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', ...args], stdio)
const cache = new Map()
function probe(file) {
  if (!cache.has(file)) cache.set(file, run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).then(r => {
    const j = JSON.parse(r.stdout)
    return { video: j.streams.find(s => s.codec_type === 'video'), audio: j.streams.find(s => s.codec_type === 'audio'), duration: Number(j.format.duration) }
  }))
  return cache.get(file)
}

// ---- 장면 표본: 압축 전에 보낸 장면과 완성본의 장면을 비교하려고 밝기 값을 드문드문 담는다 ----
class Samples {
  constructor(frames, frameBytes, lumaBytes, wide) { Object.assign(this, { frames, frameBytes, lumaBytes, wide, buf: Buffer.alloc(lumaBytes), got: new Map(), pos: 0 }) }
  feed(chunk) {
    let at = 0
    while (at < chunk.length) {
      const n = Math.floor(this.pos / this.frameBytes), off = this.pos % this.frameBytes, len = Math.min(chunk.length - at, this.frameBytes - off)
      if (this.frames.has(n) && off < this.lumaBytes) {
        const take = Math.min(len, this.lumaBytes - off); chunk.copy(this.buf, off, at, at + take)
        if (off + take === this.lumaBytes) this.got.set(n, this.pick())
      }
      at += len; this.pos += len
    }
  }
  pick() { const step = 37, count = Math.floor(this.lumaBytes / (this.wide ? 2 : 1) / step), out = new Float32Array(count); for (let i = 0; i < count; i++) out[i] = this.wide ? this.buf.readUInt16LE(i * step * 2) / 4 : this.buf[i * step]; return out }
}
function psnr(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return s === 0 ? 99 : Math.min(99, 10 * Math.log10(255 ** 2 / (s / a.length))) }

// ---- 글자: 미리보기와 같은 HTML을 크롬으로 투명하게 찍는다 ----
async function drawTexts(texts, project, W, H, tmp) {
  const bin = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'].find(f => fs.existsSync(f))
  if (!bin) throw new Error('자막을 그리려면 Google Chrome이 필요합니다')
  const p = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--force-color-profile=srgb', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  children.add(p); p.on('close', () => children.delete(p))
  try {
    const address = await new Promise((ok, no) => { let s = ''; const t = setTimeout(() => no(new Error('Chrome을 열지 못했습니다')), 20000); p.stderr.on('data', d => { s += d; const m = /ws:\/\/\S+/.exec(s); if (m) { clearTimeout(t); ok(m[0]) } }); p.on('error', no) })
    const ws = new WebSocket(address), waits = new Map(); let id = 0
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Chrome에 연결하지 못했습니다')) })
    ws.onmessage = e => { const m = JSON.parse(e.data), w = waits.get(m.id); if (w) { waits.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result) } }
    const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waits.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })) })
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const page = (m, a) => send(m, a, sessionId)
    const evaluate = async expression => { const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('자막을 그리지 못했습니다: ' + r.exceptionDetails.text); return r.result.value }
    await page('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
    await page('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    await page('Page.navigate', { url: pathToFileURL(path.join(import.meta.dirname, 'web', 'text.html')).href })
    for (let n = 0; !await evaluate("document.readyState === 'complete' && typeof textNode === 'function' && document.styleSheets.length > 1"); n++) { if (n > 100) throw new Error('자막 화면을 열지 못했습니다'); await new Promise(r => setTimeout(r, 50)) }
    for (const [n, t] of texts.entries()) {
const item = JSON.stringify(t.item), missing = await evaluate(`(async () => { // 글꼴이 진짜로 불러와졌는지 확인하고 나서 찍는다
        const p = ${JSON.stringify({ width: project.width, styles: project.styles })}, item = ${item}, bad = []; document.getElementById('texts').replaceChildren(textNode(item, p))
        for (const f of textFonts(item, p)) { const q = f.weight + ' 40px ' + JSON.stringify(f.font); if (!(await document.fonts.load(q, f.text)).length) bad.push(f.font) }
        await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return bad.join(', ') })()`)
      if (missing) throw new Error(`글꼴을 불러오지 못했습니다: ${missing}`)
      const { data } = await page('Page.captureScreenshot', { format: 'png' })
      t.png = path.join(tmp, `text${n}.png`); await fsp.writeFile(t.png, Buffer.from(data, 'base64'))
    }
    ws.close()
  } finally { const gone = once(p, 'close'); p.kill(); await gone }
}

// ---- 컷 하나를 규격에 맞는 장면들로 ----
async function cutArgs(cut, ctx) {
  const { W, H, F, rate, pix, tmp } = ctx, n = cut.to - cut.from, inputs = [], chain = []
  const fit = `scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv`
  if (!cut.file) { inputs.push('-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=${rate}`); chain.push(`format=${pix}`) }
  else if (cut.image) {
    inputs.push('-loop', '1', '-framerate', rate, '-i', cut.file)
    chain.push('format=gbrap', 'premultiply=inplace=1', 'format=gbrp', fit, `format=${pix}`) // 투명한 곳은 미리보기처럼 검정
  } else {
    const v = (await probe(cut.file)).video, known = x => x && x !== 'unknown' && x !== 'reserved'
    // 딱 그 장면의 시각으로 찾으면 소수 반올림 때문에 그 장면을 놓칠 수 있다. 4분의 1프레임 앞에서 찾고 그만큼 되돌린다
    const from = cut.in - cut.skip * cut.speed, early = from ? .25 / F : 0
    inputs.push('-ss', (from / F - early).toFixed(6), '-t', ((n + cut.skip) / F * cut.speed + .5).toFixed(6), '-i', cut.file)
    // k번째에는 원본의 (k × 빠르기 + 0.25)프레임 때 보이던 장면을 쓴다. 미리보기(player.js의 place)와 같은 계산이라 배속 컷도 똑같다
    chain.push(`setpts=(PTS-${(early + .25 / F).toFixed(9)}/TB)/${cut.speed.toFixed(9)}`, `fps=${rate}:start_time=0:round=up`)
    const wide = known(v.color_primaries) && !['bt709', 'smpte170m', 'bt470bg'].includes(v.color_primaries) || ['smpte2084', 'arib-std-b67'].includes(v.color_transfer)
    // 색 정보가 없는 영상은 브라우저처럼 HD는 bt709, 그보다 작으면 bt601로 본다
    if (!known(v.color_space)) chain.push(`setparams=colorspace=${v.height >= 720 ? 'bt709' : 'smpte170m'}`)
    chain.push(fit + (wide ? ':out_primaries=bt709:out_transfer=bt709:intent=perceptual' : ''), `format=${pix}`)
  }
  chain.push(`pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`, 'setsar=1', COLOR, 'tpad=stop=-1:stop_mode=clone')
  if (cut.skip) chain.push(`trim=start_frame=${cut.skip}`, 'setpts=PTS-STARTPTS')
  let graph = `[0:v]${chain.join(',')}[v0]`, out = 'v0', at = 1
  const over = `overlay=format=${{ yuv420p: 'yuv420', yuv420p10le: 'yuv420p10', yuv422p10le: 'yuv422p10' }[pix]}:alpha=straight`
  if (cut.light) { // 밝기: 장면마다 투명도가 다른 검은 판을 덮는다. 미리보기의 opacity와 같은 계산이다. 자막은 그 위에 놓여 어두워지지 않는다
    const file = path.join(tmp, `light${cut.from}.rgba`), px = Buffer.alloc(n * 16); for (let f = 0; f < n; f++) for (let k = 0; k < 4; k++) px[f * 16 + k * 4 + 3] = Math.round(255 * (1 - cut.light(cut.from + f)))
    fs.writeFileSync(file, px); inputs.push('-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '2x2', '-r', rate, '-i', file); graph += `;[1:v]scale=${W}:${H}:flags=neighbor[dark];[v0][dark]${over}[lit]`; out = 'lit'; at = 2
  }
  ctx.texts.filter(t => t.from < cut.to && t.to > cut.from).forEach((t, k) => {
    let text = `${at++}:v`
    if (t.item.light) { // 자막 페이드: 장면마다 글자의 투명도에 곱한다. 미리보기의 opacity와 같은 계산이다
      const file = path.join(tmp, `fade${cut.from}-${k}.gray`), px = Buffer.alloc(n * 4); for (let f = 0; f < n; f++) px.fill(Math.round(255 * Math.min(1, Math.max(0, levelAt(t.item, 'light', cut.from + f - t.from, 1)))), f * 4, f * 4 + 4)
      fs.writeFileSync(file, px); inputs.push('-loop', '1', '-framerate', rate, '-i', t.png, '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '2x2', '-r', rate, '-i', file)
      graph += `;[${text}]format=rgba,split[c${k}][p${k}];[p${k}]alphaextract[a${k}];[${at++}:v]scale=${W}:${H}:flags=neighbor,format=gray[m${k}];[a${k}][m${k}]blend=all_mode=multiply[f${k}];[c${k}][f${k}]alphamerge[t${k}]`; text = `t${k}`
    } else inputs.push('-i', t.png)
    graph += `;[${out}][${text}]${over}:enable='between(n,${t.from - cut.from},${t.to - cut.from - 1})'[v${k + 1}]`; out = `v${k + 1}`
  })
  return [...inputs, '-filter_complex', graph, '-map', `[${out}]`, '-frames:v', String(n), '-pix_fmt', pix, '-f', 'rawvideo', 'pipe:1']
}

// ---- 소리 ----
const sample = seconds => Math.round(seconds * RATE) // 시작과 끝을 각각 표본 번호로 바꿔서 이어 붙인 소리에 틈이 없다
async function mixAudio(sounds, seconds, tmp) {
  if (!sounds.length) return null
  const total = sample(seconds), inputs = [], parts = [], curves = []
  sounds.forEach((s, k) => {
    inputs.push('-ss', s.in.toFixed(6), '-t', ((s.end - s.start) * s.speed).toFixed(6), '-i', s.file)
    const tempo = []; let r = s.speed; while (r < .5) { tempo.push('atempo=0.5'); r /= .5 } while (r > 100) { tempo.push('atempo=100'); r /= 100 } if (Math.abs(r - 1) > 1e-6) tempo.push(`atempo=${r.toFixed(9)}`)
    parts.push(`[${k}:a:0]${['aresample=48000:filter_size=64', 'aformat=sample_fmts=fltp:channel_layouts=stereo', ...tempo, `atrim=end_sample=${sample(s.end) - sample(s.start)}`].join(',')}${s.level ? `[raw${k}];[raw${k}][curve${k}]amultiply,` : ','}adelay=${sample(s.start)}S:all=1[a${k}]`)
    if (s.level) curves.push([k, s])
  })
  curves.forEach(([k, s], n) => { // 소리 크기: 1000분의 1초마다 구해서 이은 곡선을 곱한다. 계단이 없어서 지직거리지 않는다
    const count = sample(s.end) - sample(s.start), gain = new Float32Array(count), step = RATE / 1000; let a = s.level(0)
    for (let x = 0; x < count; x += step) { const b = s.level((x + step) / RATE); for (let j = 0; j < step && x + j < count; j++) gain[x + j] = a + (b - a) * j / step; a = b }
    const file = path.join(tmp, `curve${k}.f32`); fs.writeFileSync(file, Buffer.from(gain.buffer)); inputs.push('-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', file); parts.push(`[${sounds.length + n}:a]pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp:channel_layouts=stereo[curve${k}]`)
  })
  const mix = path.join(tmp, 'mix.wav')
  await ffmpeg([...inputs, '-filter_complex', `${parts.join(';')};${sounds.map((_, k) => `[a${k}]`).join('')}amix=inputs=${sounds.length}:normalize=0:duration=longest,apad=whole_len=${total},atrim=end_sample=${total}[out]`, '-map', '[out]', '-c:a', 'pcm_f32le', mix], ['ignore', 'ignore', 'pipe']).done
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostdin', '-i', mix, '-af', 'astats=measure_perchannel=none:measure_overall=Peak_level', '-f', 'null', '-'])
  const peak = Number(/Peak level dB:\s*(-?[\d.]+)/.exec(stderr)?.[1] ?? -Infinity)
  if (peak <= 0) return { file: mix, peak, limited: false }
  const safe = path.join(tmp, 'mix-safe.wav')
  await ffmpeg(['-i', mix, '-af', `alimiter=limit=0.891:level=0:latency=1,apad=whole_len=${total},atrim=end_sample=${total}`, '-c:a', 'pcm_f32le', safe], ['ignore', 'ignore', 'pipe']).done
  return { file: safe, peak, limited: true }
}
async function mono(file) { const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 1 << 30 }); return new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length >> 1) * 2)) }
function sync(a, b) { // 앞뒤 60ms 안에서 가장 잘 겹치는 자리. 0이면 싱크가 맞다
  const n = Math.min(a.length, b.length); let best = { r: -2, lag: 0 }, energy = 0; for (let i = 0; i < n; i++) energy += a[i] ** 2; if (energy / n < 4) return { r: 1, lag: 0, silent: true }
  const stride = Math.max(1, Math.floor(n / 400000))
  for (let lag = -480; lag <= 480; lag += 4) { let x = 0, y = 0, z = 0; for (let i = 480; i < n - 480; i += stride) { const p = a[i], q = b[i + lag]; x += p * q; y += p * p; z += q * q } const r = x / Math.sqrt(y * z || 1); if (r > best.r + 1e-6) best = { r, lag: lag / 8 } }
  return best
}

// ---- 원본 대조: 만들 때와 다른 길로 원본 장면을 꺼내서 완성본과 비교한다 ----
const GRID = 48
async function small(args, filter, channels, count) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', ...args, '-vf', `${filter},scale=${GRID}:${GRID}:flags=area,format=${channels === 4 ? 'rgba' : 'rgb24'}`, '-frames:v', String(count), '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 })
  const size = GRID * GRID * channels, list = []
  for (let at = 0; at + size <= stdout.length; at += size) { const f = stdout.subarray(at, at + size), px = new Float32Array(GRID * GRID * 3); for (let i = 0; i < GRID * GRID; i++) for (let c = 0; c < 3; c++) px[i * 3 + c] = f[i * channels + c] * (channels === 4 ? f[i * 4 + 3] / 255 : 1); list.push(px) }
  return list
}
async function againstSource(cut, part, { W, H, F }) { // 가장 비슷한 이웃 장면과의 색 차이(0~255). 자막이 덮은 곳은 빼려고 70% 지점을 본다
  const { video: v } = await probe(cut.file); if (['smpte2084', 'arib-std-b67'].includes(v.color_transfer)) return null // HDR은 색을 일부러 바꾼다
  const mid = (cut.from + cut.to) >> 1, turned = Math.abs(v.side_data_list?.find(s => s.rotation)?.rotation || 0) % 180 === 90
  const [sn, sd] = (v.sample_aspect_ratio || '1:1').split(':').map(Number); let w = v.width * (sn && sd ? sn / sd : 1), h = v.height; if (turned) [w, h] = [h, w]
  const k = Math.min(W / w, H / h), bw = Math.floor(w * k / 2) * 2, bh = Math.floor(h * k / 2) * 2
  const matrix = v.pix_fmt?.startsWith('yuv') && (!v.color_space || v.color_space === 'unknown') ? `scale=in_color_matrix=${v.height >= 720 ? 'bt709' : 'bt601'},` : ''
  const at = Math.max(0, (cut.in + (mid - cut.from) * cut.speed - 1.5 * cut.speed) / F)
  const [refs, [mine]] = await Promise.all([
    cut.image ? small(['-i', cut.file], 'format=rgba', 4, 1) : small(['-ss', at.toFixed(6), '-i', cut.file], `${matrix}fps=${(F / cut.speed).toFixed(6)}`, 3, 4),
    small(['-ss', Math.max(0, (mid - .5) / F).toFixed(6), '-i', part], `crop=${bw}:${bh}`, 3, 1)])
  if (!refs.length || !mine) return 255
  if (cut.light) for (const ref of refs) for (let i = 0; i < ref.length; i++) ref[i] *= cut.light(mid) // 일부러 어둡게 한 만큼 원본도 어둡게 해서 견준다
  return Math.min(...refs.map(ref => { const d = []; for (let i = 0; i < GRID * GRID; i++) d.push(Math.max(Math.abs(ref[i * 3] - mine[i * 3]), Math.abs(ref[i * 3 + 1] - mine[i * 3 + 1]), Math.abs(ref[i * 3 + 2] - mine[i * 3 + 2]))); return d.sort((a, b) => a - b)[Math.floor(d.length * .7)] }))
}

let nominal = 24 // 시간 표시용 1초의 프레임 수
const name = i => `${i.src ? path.basename(i.src) : i.note || '이름 없는 컷'} (${Math.floor(i.start / nominal / 60)}:${String(Math.floor(i.start / nominal) % 60).padStart(2, '0')})` // 사용자에게는 파일 이름과 시작 시간으로 말한다

async function main() {
  const project = JSON.parse(await fsp.readFile(path.join(dir, 'project.json'), 'utf8')) // 시작할 때의 편집으로 끝까지 간다
  const format = wants.format || (FORMATS[project.format] ? project.format : 'h264'); if (!Object.hasOwn(CODECS, format)) throw new Error('파일 형식은 h264, h265, prores 중 하나입니다')
  const { width: W, height: H, fps } = checkSettings({ ...project, ...(wants.size && { width: Number(wants.size[1]), height: Number(wants.size[2]) }) }), settings = { width: W, height: H, fps, format }; checkSettings(project); report({ settings }, true) // 자막 크기는 project.width에 견준 비율이라 다른 크기로 만들어도 자리가 같다
  const rate = FPS[fps], F = rateOf(fps); toFrames(project); toLooks(project); checkFrames(project); checkTexts(project); checkLevels(project); nominal = Math.round(fps)
  const codec = CODECS[format], pix = codec.pix, wide = pix.includes('10'), warnings = [], small = new Set()
  const visible = type => project.tracks.filter(t => t.type === type && !t.hidden).flatMap(t => t.items).filter(i => i.end > i.start).sort((a, b) => a.start - b.start)
  const videos = visible('video'), shown = shownCuts(project) // 트랙이 여러 개면 위에 있는 것만 보이고 들린다
  const audios = project.tracks.find(t => t.type === 'audio' && !t.hidden)?.items.filter(i => i.end > i.start) || []
  const texts = visible('text').map(item => ({ item, from: item.start, to: item.end }))
  const { frames: N, blocked, fills } = renderPlan(project); if (blocked) throw new Error(blocked)

  // 타임라인을 빈틈까지 포함해 프레임 단위 조각으로
  const locate = src => sourcePath(dir, src, () => project.roots), cuts = [], sounds = []; let cursor = 0
  warnings.push(...fills.map(t => t.replace('채웁니다', '채웠습니다')))
  for (const { item: i, from, to } of shown) {
    const file = await locate(i.src).catch(() => { throw new Error(`${name(i)} 소스를 찾을 수 없습니다: ${i.src}`) }), image = isImage(file)
    const speed = image || i.out == null ? 1 : (i.out - (i.in || 0)) / (i.end - i.start), offset = from - i.start
    if (!(speed > 0)) throw new Error(`${name(i)}의 원본 구간이 올바르지 않습니다`)
    if (from > cursor) cuts.push({ from: cursor, to: from })
    const p = await probe(file); if (!p.video) throw new Error(`${name(i)} 소스에 영상이 없습니다`)
    // 가운데가 가려져 뒤쪽 조각만 쓸 때, 빠르기를 바꾼 컷은 처음부터 풀어서 앞을 버려야 통째로 만들 때와 같은 장면이 나온다
    const start = (i.in || 0) + offset * speed, skip = !image && offset && (speed !== 1 || start / F >= p.duration) ? offset : 0
    cuts.push({ id: name(i), file, image, from, to, in: start, skip, speed, light: i.light && (f => levelAt(i, 'light', f - i.start, 1)) }); cursor = to
    if (!image) {
      const turned = Math.abs(p.video.side_data_list?.find(s => s.rotation)?.rotation || 0) % 180 === 90, [w, h] = turned ? [p.video.height, p.video.width] : [p.video.width, p.video.height]
      if (Math.min(W / w, H / h) > 1.05) small.add(path.basename(i.src))
      if ((start + (to - from) * speed) / F > p.duration + 1.5 / F) warnings.push(`${name(i)} 원본이 짧아 마지막 장면이 멈춰 있습니다`)
      if (p.audio && !i.mute) sounds.push({ file, start: from / F, end: to / F, in: start / F, speed, level: i.volume && (t => levelAt(i, 'volume', offset + t * F)) })
    }
  }
  if (small.size) warnings.push(`원본이 작아 흐릴 수 있습니다: ${[...small].join(', ')}`)
  if (cursor < N) cuts.push({ from: cursor, to: N })
  for (const i of audios) { const file = await locate(i.src).catch(() => { throw new Error(`${name(i)} 소스를 찾을 수 없습니다: ${i.src}`) }); if (!(await probe(file)).audio) throw new Error(`${name(i)} 소스에 소리가 없습니다`); sounds.push({ file, start: i.start / F, end: i.end / F, in: (i.in || 0) / F, speed: 1, level: i.volume && (t => levelAt(i, 'volume', t * F)) }) }

  const out = path.join(dir, 'renders'); await fsp.mkdir(out, { recursive: true })
  const d = new Date(), two = x => String(x).padStart(2, '0'), stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  const result = `${path.basename(dir)}_${W}x${H}_${stamp}${codec.ext}`, part = path.join(out, `.${stamp}.part${codec.ext}`), view = format === 'h264' ? null : path.join(out, `.${stamp}.view.mp4`)
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cida-render-'))
  let made = false
  cleanup = () => { fs.rmSync(part, { force: true }); if (view && !made) fs.rmSync(view, { force: true }); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }
  warnings.splice(0, Infinity, ...new Set(warnings)); report({ total: N, step: '글자와 소리 준비하는 중' }, true)
  if (texts.length) await drawTexts(texts, project, W, H, tmp)
  const sound = await mixAudio(sounds, N / F, tmp)
  if (sound?.limited) warnings.push(`소리가 너무 커서(${sound.peak.toFixed(1)}dB) 깨지지 않게 줄였습니다`)

  // 장면 만들기
  const lumaBytes = W * H * (wide ? 2 : 1), frameBytes = lumaBytes * (pix.includes('422') ? 2 : 1.5)
  const marks = new Set(cuts.flatMap(c => [c.from, (c.from + c.to) >> 1, c.to - 1])), sent = new Samples(marks, frameBytes, lumaBytes, wide)
  const enc = ffmpeg(['-f', 'rawvideo', '-pix_fmt', pix, '-s', `${W}x${H}`, '-r', rate, '-i', 'pipe:0', ...(sound ? ['-i', sound.file] : []), '-map', '0:v', ...(sound ? ['-map', '1:a'] : []), '-vf', COLOR, ...codec.video, '-g', String(Math.round(F * 2)), '-pix_fmt', pix, ...(sound ? codec.audio : []), ...codec.more, part].filter((x, i, a) => format !== 'prores' || (x !== '-g' && a[i - 1] !== '-g')), ['pipe', 'ignore', 'pipe'])
  enc.stdin.on('error', () => {})
  for (const cut of cuts) {
    const dec = ffmpeg(await cutArgs(cut, { W, H, F, rate, pix, texts, tmp }), ['ignore', 'pipe', 'pipe']), before = sent.pos
    for await (const chunk of dec.stdout) {
      sent.feed(chunk)
      if (!enc.stdin.write(chunk)) await Promise.race([once(enc.stdin, 'drain'), enc.done.then(() => { throw new Error('인코더가 먼저 끝났습니다') })])
      const done = sent.pos / frameBytes; report({ percent: Math.floor(done / N * 80), step: '장면 만드는 중' })
    }
    await dec.done
    if (sent.pos - before !== (cut.to - cut.from) * frameBytes) throw new Error(`${cut.id || '빈 곳'}의 장면 수가 맞지 않습니다`)
  }
  enc.stdin.end(); report({ step: '마무리하는 중', percent: 80 }, true); await enc.done

  // 검사: 완성본을 끝까지 다시 풀어서 비교
  report({ step: '잘 나왔는지 확인하는 중', percent: 82 }, true)
  const got = new Samples(marks, frameBytes, lumaBytes, wide), dec = ffmpeg(['-xerror', '-i', part, '-map', '0:v', '-fps_mode', 'passthrough', '-pix_fmt', pix, '-f', 'rawvideo', 'pipe:1'], ['ignore', 'pipe', 'pipe'])
  for await (const chunk of dec.stdout) { got.feed(chunk); report({ percent: 82 + Math.floor(got.pos / frameBytes / N * 17) }) }
  await dec.done
  const p = await probe(part), v = p.video, frames = got.pos / frameBytes, checks = []
  const check = (label, ok, detail) => checks.push({ label, ok, detail })
  const [rn, rd] = v.r_frame_rate.split('/').map(Number)
  check('규격', v.width === W && v.height === H && v.codec_name === codec.name && v.pix_fmt === pix && Math.abs(rn / rd - F) < 1e-3 && v.color_space === 'bt709', `${v.width}×${v.height}, 초당 ${fps}장, ${v.codec_name} ${v.pix_fmt}, ${v.color_space}`)
  check('장면 수', frames === N, `${frames} / ${N}`)
  let worst = { db: 99 }
  for (const c of cuts) for (const f of [c.from, (c.from + c.to) >> 1, c.to - 1]) { const a = sent.got.get(f), b = got.got.get(f), db = a && b ? psnr(a, b) : 0; if (db < worst.db) worst = { db, f, id: c.id } }
  check('컷 위치와 화질', worst.db >= 30, `컷 ${cuts.filter(c => c.id).length}개의 첫/가운데/끝 장면 비교, 가장 낮은 곳 ${worst.db.toFixed(1)}dB${worst.id ? ` (${worst.id})` : ''}`)
  const real = cuts.filter(c => c.file), diffs = []; let next = 0
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < real.length) { const c = real[next++], d = await againstSource(c, part, { W, H, F }); if (d == null) warnings.push(`${c.id} 컷은 HDR이라 일반 화면 색으로 바꿨습니다`); else diffs.push({ id: c.id, d }) } }))
  if (diffs.length) { const off = diffs.filter(x => x.d > 14), top = diffs.reduce((a, b) => b.d > a.d ? b : a); check('원본과 같은 장면과 색', !off.length, off.length ? `다른 컷: ${off.map(x => x.id).join(', ')}` : `컷 ${diffs.length}개, 가장 큰 색 차이 ${(top.d / 2.55).toFixed(1)}% (${top.id})`) }
  if (sound) {
    const s = sync(await mono(sound.file), await mono(part)), off = Math.abs(Number(p.audio?.duration) - N / F)
    check('소리 싱크', !!p.audio && Math.abs(s.lag) <= 5 && s.r > .95 && off < .06, s.silent ? '소리가 거의 없음' : `어긋남 ${Math.abs(s.lag).toFixed(1)}ms, 일치 ${(s.r * 100).toFixed(1)}%`)
  }
  const bad = checks.filter(c => !c.ok); report({ checks, warnings })
  if (bad.length) throw new Error(`검사를 통과하지 못했습니다: ${bad.map(c => `${c.label} ${c.detail}`).join(', ')}`)
  if (view) { // 브라우저가 못 여는 형식이라 창에서 볼 가벼운 영상을 따로 둔다. 지난번 것은 지운다. 못 만들어도 완성본에는 상관없다
    report({ step: '마무리하는 중', percent: 99 }, true)
    await ffmpeg(['-i', part, '-vf', `scale=w='if(gt(iw,ih),-2,min(iw,1080))':h='if(gt(iw,ih),min(ih,1080),-2)',format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', view], ['ignore', 'ignore', 'pipe']).done.catch(() => fs.rmSync(view, { force: true })); made = fs.existsSync(view)
  }
  for (const f of await fsp.readdir(out)) if (/^\.\d{8}-\d{6}\.view\.mp4$/.test(f) && path.join(out, f) !== view) await fsp.rm(path.join(out, f), { force: true })
  await fsp.rename(part, path.join(out, result)); cleanup()
  report({ state: 'done', percent: 100, step: '완료', file: 'renders/' + result, bytes: (await fsp.stat(path.join(out, result))).size, seconds: N / F, took: Math.round((Date.now() - new Date(state.started)) / 1000), view: made ? 'renders/' + path.basename(view) : undefined }, true)
  console.log(JSON.stringify(state, null, 1))
}

let cleanup = () => {}
function stop(patch, code) { children.forEach(c => c.kill('SIGKILL')); cleanup(); report(patch, true); process.exit(code) }
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => stop({ state: 'cancelled', step: '취소했습니다' }, 1))
if (!fs.existsSync(path.join(dir, 'project.json'))) { console.error('프로젝트 폴더를 알려 주세요'); process.exit(2) }
const prev = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
if (prev.state === 'running' && prev.pid !== process.pid && alive(prev.pid)) { console.error('이미 렌더링하고 있습니다'); process.exit(3) }
report(prev.pid === process.pid && prev.settings ? { settings: prev.settings } : {}, true)
main().catch(e => { console.error(e.stack); stop({ state: 'failed', step: '실패했습니다', error: e.message }, 1) })
