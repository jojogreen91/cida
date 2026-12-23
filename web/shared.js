// 화면과 서버가 같이 쓰는 계산. 파일이나 화면을 건드리지 않는 순수한 함수만 둔다.
// 시간은 전부 정수 프레임이다. 초는 원본 파일에서 꺼내거나 글자로 보여 줄 때만 계산한다.
export const FPS = { 23.976: '24000/1001', 24: '24', 25: '25', 29.97: '30000/1001', 30: '30', 50: '50', 59.94: '60000/1001', 60: '60' } // 화면의 숫자 -> 방송 규격의 정확한 분수
export const rateOf = fps => { const [n, d = 1] = FPS[fps].split('/').map(Number); return n / d }
export const FORMATS = { h264: 'H.264 MP4, 어디서나 재생', h265: 'H.265 MP4 10비트, 같은 화질에 작은 용량', prores: 'ProRes 422 HQ MOV, 원본 보관과 후반 작업' }
export const RATIOS = [['16:9', 16, 9], ['9:16', 9, 16], ['1:1', 1, 1], ['4:5', 4, 5], ['4:3', 4, 3], ['2.39:1', 2.39, 1]]
export const QUALITIES = [[720, 'HD (720)'], [1080, 'Full HD (1080)'], [1440, 'QHD (1440)'], [2160, '4K (2160)']]
const even = x => Math.round(x / 2) * 2
export function sizeOf([, a, b], q) { return a / b > 16 / 9 + .01 ? [even(q * 16 / 9), even(q * 16 / 9 * b / a)] : a >= b ? [even(q * a / b), q] : [q, even(q * b / a)] }

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), two = n => String(n).padStart(2, '0')
export const kind = src => /\.(png|jpe?g|webp|gif)$/i.test(src) ? 'image' : /\.(mp3|wav|m4a|aac|flac)$/i.test(src) ? 'audio' : 'video'
export const label = i => i.lines ? i.lines.map(l => l.text).join(' ') : i.src ? i.src.split('/').pop() : i.note || '만드는 중' // 사용자에게는 소스 파일 이름으로 말한다. id는 안에서만 쓴다
export function timecode(f, fps) { const n = Math.round(fps), s = Math.floor(f / n); return [`${two(Math.floor(s / 60))}:${two(s % 60)}`, ':' + two(f % n)] } // 분:초, :프레임
export const METERS = ['4/4', '3/4', '2/4', '5/4', '6/8', '7/8', '12/8'] // 박자. BPM은 4분음표 기준이다
// 영상 라인이 여러 개일 때 무엇이 보이나: 위 라인(tracks에서 앞)이 아래를 다 가린다. 숨긴 라인과 아직 만드는 중인 클립은 아래를 가리지 않는다. 미리보기와 렌더링이 같이 쓴다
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
export const byStart = track => track.items.sort((a, b) => a.start - b.start)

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
  if (next) { if (next.out != null) next.in = clamp(Math.round((next.in || 0) + (s - next.start) * speed(next)), 0, next.out - 1); next.start = s }
}
export function changeFps(p, fps) { // 같은 순간을 가리키게 프레임 번호를 바꾼다
  const k = rateOf(fps) / rateOf(p.fps), f = n => Math.round(n * k)
  for (const i of p.tracks.flatMap(t => t.items)) { const same = i.out != null && i.out - (i.in || 0) === i.end - i.start; i.start = f(i.start); i.end = Math.max(i.start + 1, f(i.end)); if (i.in != null) i.in = f(i.in); if (i.out != null) i.out = same ? (i.in || 0) + i.end - i.start : Math.max((i.in || 0) + 1, f(i.out)) }
  p.fps = fps
}
