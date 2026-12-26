// 화면과 서버가 같이 쓰는 계산. 파일이나 화면을 건드리지 않는 순수한 함수만 둔다.
// 시간은 전부 정수 프레임이다. 초는 원본 파일에서 꺼내거나 글자로 보여 줄 때만 계산한다.
export const FPS = { 23.976: '24000/1001', 24: '24', 25: '25', 29.97: '30000/1001', 30: '30', 50: '50', 59.94: '60000/1001', 60: '60' } // 화면의 숫자 -> 방송 규격의 정확한 분수
export const rateOf = fps => { const [n, d = 1] = FPS[fps].split('/').map(Number); return n / d }
// 렌더링할 때 고르는 파일 형식: [이름, 고를 때 읽는 말, 다 만든 뒤에 읽는 말, 장면의 점 하나에 드는 비트(넉넉하게 잡은 값, 예상 용량에 쓴다)]
export const FORMATS = {
  h264: ['H.264 (MP4)', '어디서나 재생됩니다. 보내거나 올릴 때 좋습니다.', '어디서나 재생됩니다. 그대로 보내거나 올리면 됩니다.', .5],
  h265: ['H.265 (MP4)', '용량이 작습니다. 오래된 기기는 못 열 수 있습니다.', '용량이 작습니다. 오래된 기기는 못 열 수 있습니다.', .35],
  prores: ['ProRes (MOV)', '용량이 큽니다. 다른 편집 프로그램에 넘길 때 씁니다.', '다른 편집 프로그램에 넘기는 파일입니다.', 3.6],
}
export const RATIOS = [['16:9', 16, 9], ['9:16', 9, 16], ['1:1', 1, 1], ['4:5', 4, 5], ['4:3', 4, 3], ['2.39:1', 2.39, 1]]
export const QUALITIES = [[720, 'HD (720)'], [1080, 'Full HD (1080)'], [1440, 'QHD (1440)'], [2160, '4K (2160)']]
const even = x => Math.round(x / 2) * 2
export function sizeOf([, a, b], q) { return a / b > 16 / 9 + .01 ? [even(q * 16 / 9), even(q * 16 / 9 * b / a)] : a >= b ? [even(q * a / b), q] : [q, even(q * b / a)] }

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), two = n => String(n).padStart(2, '0')
export const kind = src => /\.(png|jpe?g|webp|gif)$/i.test(src) ? 'image' : /\.(mp3|wav|m4a|aac|flac)$/i.test(src) ? 'audio' : 'video'
// ---- 문서: 프로젝트의 docs/ ----
export const DOC_TEXT = ['.md', '.txt']
export const docKind = f => /\.(md|txt)$/i.test(f) ? 'text' : /\.pdf$/i.test(f) ? 'pdf' : kind(f)
export const label = i => i.lines ? i.lines.map(l => l.text).join(' ') : i.src ? i.src.split('/').pop() : i.note || '빈 컷' // 사용자에게는 소스 파일 이름으로 말한다. id는 안에서만 쓴다
export function timecode(f, fps) { const n = Math.round(fps), s = Math.floor(f / n); return [`${two(Math.floor(s / 60))}:${two(s % 60)}`, ':' + two(f % n)] } // 분:초, :프레임
export const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8', '12/8'] // 박자. BPM은 4분음표 기준이다
// 영상 트랙이 여러 개일 때 무엇이 보이나: 위 트랙(tracks에서 앞)이 아래를 다 가린다. 숨긴 트랙과 빈 컷(src 없음)은 아래를 가리지 않는다. 미리보기와 렌더링이 같이 쓴다
export function shownAt(p, f) {
  let wait
  for (const t of p.tracks) if (t.type === 'video' && !t.hidden) { const i = t.items.findLast(i => i.start <= f && f < i.end); if (i?.src) return i; wait ??= i }
  return wait
}
export function shownCuts(p) { // 보이는 것만 시간 순서로 [{item, from, to}]. 가운데가 가려진 클립은 여러 조각이 된다
  const list = p.tracks.filter(t => t.type === 'video' && !t.hidden).flatMap(t => t.items), at = [...new Set(list.flatMap(i => [i.start, i.end]))].sort((a, b) => a - b), cuts = []
  for (let n = 0; n + 1 < at.length; n++) { const item = shownAt(p, at[n]), last = cuts.at(-1); if (!item) continue; if (last?.item === item && last.to === at[n]) last.to = at[n + 1]; else cuts.push({ item, from: at[n], to: at[n + 1] }) }
  return cuts
}
// ---- 렌더링: 크기와, 만들기 전에 알 수 있는 것 ----
const shortSide = p => p.width / p.height > 16 / 9 + .01 ? p.width * 9 / 16 : Math.min(p.width, p.height) // 화질 숫자(720, 1080…)를 세는 방법은 sizeOf와 같다
export function renderSizes(p) { // 이 프로젝트를 렌더링할 수 있는 크기 [화질, 이름, 가로, 세로]. 비율은 프로젝트 그대로. 화질이 null이면 목록에 없는 프로젝트 크기다
  const own = shortSide(p), list = QUALITIES.map(([q, name]) => [q, name.replace(/ \(.*/, ''), even(p.width * q / own), even(p.height * q / own)]), mine = list.find(x => Math.abs(x[2] - p.width) <= 2 && Math.abs(x[3] - p.height) <= 2)
  if (mine) { mine[2] = p.width; mine[3] = p.height } else list.push([null, '프로젝트 크기', p.width, p.height])
  return list.filter(x => x[2] <= 8192 && x[3] <= 8192).sort((a, b) => a[2] - b[2])
}
export function renderPlan(p) { // 길이, 렌더링할 수 없는 까닭(blocked), 비어 있는 곳을 어떻게 채우는지. 렌더링 창과 렌더러가 같이 쓴다
  const on = type => p.tracks.filter(t => t.type === type && !t.hidden).flatMap(t => t.items).filter(i => i.end > i.start), n = Math.round(p.fps)
  const videos = on('video'), texts = on('text'), sounds = p.tracks.find(t => t.type === 'audio' && !t.hidden)?.items || [], cuts = shownCuts(p), frames = Math.max(0, ...[...videos, ...texts, ...sounds].map(i => i.end))
  const names = list => [...new Set(list)].map(i => `${label(i)} (${Math.floor(i.start / n / 60)}:${two(Math.floor(i.start / n) % 60)})`).join(', '), wait = cuts.filter(c => !c.item.src).map(c => c.item), covered = videos.filter(i => !i.src && !wait.includes(i))
  const last = Math.max(0, ...cuts.map(c => c.to)), tail = frames - last, hole = last - cuts.reduce((s, c) => s + c.to - c.from, 0), sec = f => (f / rateOf(p.fps)).toFixed(1)
  return {
    frames, seconds: frames / rateOf(p.fps), blocked: !videos.length && !texts.length ? '타임라인에 영상이 없습니다' : wait.length ? `아직 영상이 없는 컷이 있습니다: ${names(wait)}` : null,
    fills: videos.length ? [covered.length && `영상이 없는 컷은 아래 트랙의 장면으로 채웁니다: ${names(covered)}`, hole > 1 && `중간에 비어 있는 ${sec(hole)}초는 검은 화면입니다`, tail > 1 && `마지막 ${sec(tail)}초는 검은 화면입니다`].filter(Boolean) : [],
  }
}
export const byStart = track => track.items.sort((a, b) => a.start - b.start)

// ---- 페이드와 곡선: 클립의 소리 크기(volume)와 화면 밝기(light, 자막은 글자의 진하기). 미리보기와 렌더링이 같은 계산을 쓴다 ----
// {in, inEase, out, outEase, points:[{at, value, ease}]}. in과 out은 페이드 길이라 클립을 잘라도 양 끝에 붙어 있다. points는 클립 맨 앞에서 센 프레임과 크기(0~1)이고, 셋을 곱한 것이 최종 크기다
export const LEVELS = { volume: '소리 크기', light: '화면 밝기' }
export const EASES = { linear: [0, 0, 1, 1], smooth: [.42, 0, .58, 1], slow: [.42, 0, 1, 1], fast: [0, 0, .58, 1], hold: null } // hold: 그대로 있다가 끝에서 한 번에 바뀐다
export function easeOf(e = 'smooth') { // 이름이나 "x1,y1,x2,y2"(CSS cubic-bezier와 같다). 못 읽으면 undefined
  if (Object.hasOwn(EASES, e)) return EASES[e]
  const n = String(e).split(',').map(x => x.trim() === '' ? NaN : Number(x)); return n.length === 4 && n.every(x => x >= 0 && x <= 1) ? n : undefined
}
export function easing(e, x) { // 0~1의 때를 0~1의 크기로
  const c = easeOf(e); if (x <= 0) return 0; if (x >= 1) return 1; if (!c) return 0
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3; let lo = 0, hi = 1
  for (let n = 0; n < 30; n++) { const mid = (lo + hi) / 2; if (at(c[0], c[2], mid) < x) lo = mid; else hi = mid }
  return at(c[1], c[3], (lo + hi) / 2)
}
export function levelAt(i, what, t, tail = 0) { // t: 클립 맨 앞에서 센 프레임(소수도 된다). 장면은 tail을 1로 해서 마지막 프레임이 완전히 어두워지게 한다
  const s = i[what]; if (!s) return 1; const last = i.end - i.start - tail, list = s.points || []; let v = 1
  if (list.length) { const n = list.findLastIndex(p => p.at <= t), a = list[Math.max(0, n)], b = list[n + 1]; v = n < 0 || !b ? a.value : a.value + (b.value - a.value) * easing(a.ease, (t - a.at) / (b.at - a.at)) }
  if (s.in) { const n = Math.max(1, Math.min(s.in, last)); v *= easing(s.inEase, t / n) }
  if (s.out) { const n = Math.max(1, Math.min(s.out, last)); v *= 1 - easing(s.outEase, (t - last + n) / n) }
  return v
}
export function slidePoints(i, by) { for (const k in LEVELS) for (const p of i[k]?.points || []) p.at -= by } // 앞을 자르면 점은 보이던 자리에 그대로 있다. 잘려 나간 점도 남겨 두어 다시 늘리면 돌아온다

export function splitLevels(i, k) { // 앞에서 k프레임째에 나눴을 때 앞과 뒤가 가질 크기. 이어서 들으면 나누기 전과 같다
  const parts = [{}, {}], len = i.end - i.start
  for (const what in LEVELS) {
    const s = i[what], tail = what === 'light' ? 1 : 0; if (!s) continue; const { in: a, inEase, out: b, outEase, points } = s, move = (list, by) => list.map(p => ({ ...p, at: p.at - by })); let halves
    if (k >= (a || 0) && k <= len - (b ? b + tail : 0)) halves = [{ ...(a && { in: a, ...(inEase && { inEase }) }), ...(points && { points }) }, { ...(b && { out: b, ...(outEase && { outEase }) }), ...(points && { points: move(points, k) }) }] // 나눈 곳 너머의 점도 남겨 두어야 선이 그대로다
    else { // 페이드 한가운데를 나누면 모양을 점으로 옮긴다
      const step = Math.ceil(len / 800), at = new Set([k, len]); for (let f = 0; f < len; f += step) at.add(f)
      const drawn = [...at].sort((x, y) => x - y).map(f => ({ at: f, value: Math.round(Math.min(1, Math.max(0, levelAt(i, what, f, tail))) * 1e4) / 1e4, ease: 'linear' })); halves = [drawn.filter(p => p.at <= k), move(drawn.filter(p => p.at >= k), k)].map(points => ({ points }))
    }
    halves.forEach((h, n) => { if (Object.keys(h).length) parts[n][what] = h })
  }
  return parts
}

// ---- 클립의 길이와 원본 구간. sourceEnd는 원본이 끝나는 프레임 ----
export const speed = i => i.out == null ? 1 : (i.out - (i.in || 0)) / (i.end - i.start)
export function fit(i, start, end, sourceEnd) { // 자리가 바뀌어도 빠르기는 그대로. 원본이 모자랄 때만 느려진다
  if (i.out != null) { const r = speed(i); i.out = Math.max((i.in || 0) + 1, Math.round(Math.min((i.in || 0) + (end - start) * r, Math.max(i.out, sourceEnd ?? i.out)))) }
  i.start = start; i.end = end
}
export function trimLimit(track, i, sourceEnd) { // 끝을 어디까지 늘릴 수 있는지와, 붙어 있어서 같이 밀리는 다음 클립
  const next = track.items.find(o => o !== i && o.start === i.end), spare = i.out == null ? Infinity : Math.floor(Math.max(0, (sourceEnd ?? i.out) - i.out) / speed(i))
  return { next, wall: Math.min(i.end + spare, next ? next.end - 1 : Math.min(Infinity, ...track.items.filter(o => o.start > i.end).map(o => o.start))) }
}
export const pushed = (next, end) => next.out == null ? end : Math.max(end, next.start - Math.floor((next.in || 0) / speed(next))) // 앞쪽 원본이 없으면 빈틈으로 둔다
export function trimEnd(track, i, end, sourceEnd) {
  const { next } = trimLimit(track, i, sourceEnd), s = next && pushed(next, end); fit(i, i.start, end, sourceEnd)
  if (next) { if (next.out != null) next.in = clamp(Math.round((next.in || 0) + (s - next.start) * speed(next)), 0, next.out - 1); slidePoints(next, s - next.start); next.start = s }
}
export function changeFps(p, fps) { // 같은 순간을 가리키게 프레임 번호를 바꾼다
  const k = rateOf(fps) / rateOf(p.fps), f = n => Math.round(n * k)
  for (const i of p.tracks.flatMap(t => t.items)) { const same = i.out != null && i.out - (i.in || 0) === i.end - i.start; i.start = f(i.start); i.end = Math.max(i.start + 1, f(i.end)); if (i.in != null) i.in = f(i.in); if (i.out != null) i.out = same ? (i.in || 0) + i.end - i.start : Math.max((i.in || 0) + 1, f(i.out))
    for (const l of Object.keys(LEVELS).map(k => i[k]).filter(Boolean)) { for (const k of ['in', 'out']) if (l[k]) l[k] = Math.max(1, f(l[k])); if (l.points) l.points = l.points.map(x => ({ ...x, at: f(x.at) })).filter((x, n, a) => x.at !== a[n + 1]?.at) }
  }
  p.fps = fps
}
