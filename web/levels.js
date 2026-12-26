// 클립 위의 선: 페이드와 크기 곡선이 어떻게 걸려 있는지 보여 주기만 한다. 바꾸는 것은 AI가 set_fade와 set_curve로 한다. 소리 클립은 소리 크기, 영상과 이미지는 화면 밝기, 자막은 글자의 진하기를 그린다
import { levelAt } from './shared.js'
import { el } from './core.js'

const TOP = 5, TALL = 90 // 선이 위아래 끝에서 잘리지 않게 조금 안쪽에 그린다(100이 클립 높이)
function graph(t, i, box) {
  const what = t.type === 'audio' ? 'volume' : 'light', s = i[what]; if ((t.type !== 'text' && !i.src) || !s) return
  const len = i.end - i.start, at = new Set(Array.from({ length: 161 }, (_, n) => len * n / 160))
  for (let n = 0; n <= 40; n++) { at.add(Math.min(len, (s.in || 0) * n / 40)); at.add(Math.max(0, len - (s.out || 0) * n / 40)) } // 짧은 페이드도 확대했을 때 각지지 않게
  for (const f of [s.in, len - (s.out || 0), ...(s.points || []).flatMap(p => [p.at - .01, p.at])]) if (f >= 0 && f <= len) at.add(f) // 선이 꺾이는 곳은 빠뜨리지 않는다
  const d = [...at].sort((a, b) => a - b).map(f => `${(f / len * 1000).toFixed(2)},${(TOP + TALL * (1 - levelAt(i, what, f))).toFixed(2)}`).join(' L')
  box.append(el('div', { className: 'graph', innerHTML: `<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path class="shade" d="M0,0 L${d} L1000,0 Z"/><path class="line" d="M${d}"/></svg>` }))
}

export { graph }
