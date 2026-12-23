// 열린 프로젝트를 읽는 계산: 트랙과 클립 찾기, 시간과 박자
import { rateOf, timecode } from './shared.js'
import { S } from './core.js'

const track = type => S.project.tracks.find(t => t.type === type)
const items = () => S.project.tracks.flatMap(t => t.items)
const find = id => items().find(i => i.id === id)
// 시간은 전부 정수 프레임이다(start, end, in, out, 멈춰 있을 때의 time). 초는 파일을 재생하거나 글자로 보여 줄 때만 계산한다
const F = () => rateOf(S.project.fps), nominal = () => Math.round(S.project.fps) // nominal: 시간 표시에서 1초로 세는 프레임 수
const length = () => Math.max(10 * nominal(), ...items().map(i => i.end))
// 눈금 단위(time, frame, bar). 마디는 BPM이 있을 때만
const unit = () => S.ruler === 'bar' && !S.project.grid ? 'time' : S.ruler
const meter = () => (S.project.grid.meter || '4/4').split('/').map(Number) // [한 마디의 박 수, 박의 음표]
const beat = () => S.project.grid ? 60 / S.project.grid.bpm * 4 / meter()[1] * F() : 0, bar1 = () => S.project.grid.bar1 * F() // 박자는 프레임에 딱 안 떨어지니 쓸 때 가까운 프레임으로 맞춘다
const frameNow = () => Math.floor(S.time + 1e-3)
let free = false;
 addEventListener('pointermove', e => free = e.altKey, true) // Option을 누르고 끌면 박자에 안 붙는다
const snap = t => !free && unit() === 'bar' ? Math.max(0, Math.round(bar1() + Math.round((t - bar1()) / beat()) * beat())) : Math.max(0, Math.round(t))
function barBeat(t) { if (!beat()) return ''; const n = Math.floor((t + .5 - bar1()) / beat()); const [per] = meter(); return n < 0 ? '시작 전' : `${Math.floor(n / per) + 1}마디 ${n % per + 1}박` }
const clock = t => `${Math.floor(t / 60)}:${(Math.floor(t % 60 * 10) / 10).toFixed(1).padStart(4, '0')}`
const code = f => timecode(f, S.project.fps) // [분:초, :프레임]
const span = f => { const n = nominal(), s = Math.floor(f / n), r = f % n; return [s && s + '초', (r || !s) && r + '프레임'].filter(Boolean).join(' ') }
const ending = () => Math.max(0, ...S.project.tracks.filter(t => !t.hidden).flatMap(t => t.items).map(i => i.end))
const at = (t, f) => t.items.findLast(i => i.start <= f && f < i.end)

export { track, items, find, F, nominal, length, unit, meter, beat, bar1, frameNow, free, snap, barBeat, clock, code, span, ending, at }
