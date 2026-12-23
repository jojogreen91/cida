// 첫 화면의 'AI 연결': 지금 붙어 있는 AI를 보여 주고, 눌렀을 때만 등록한다
import { S, $, el, api } from './core.js'

let busy = '', ready = new Promise(r => setTimeout(r, 1500)) // 로고가 다 나온 다음에 반짝이가 이어지게
async function showAI() {
  const r = await api('ai').catch(() => null); if (!r) return
  ready.then(() => $('ai').classList.toggle('on', r.connected.length > 0)); $('ai').title = r.connected.length ? `${r.connected.join(', ')} 연결됨` : 'AI 연결하기'; $('ai').setAttribute('aria-label', $('ai').title)
  const row = (name, state, buttons, on) => el('li', { className: on ? 'on' : '' }, el('i'), el('b', { textContent: name }), el('span', { textContent: state }), ...buttons.filter(Boolean))
  const copy = (label, text, done) => el('button', { textContent: label, onclick: () => navigator.clipboard.writeText(text).then(() => $('linksay').textContent = done, () => $('linksay').textContent = text) }) // 복사가 막히면 글을 그대로 보여 준다
  const others = r.connected.filter(n => !r.apps.some(a => a.name === n))
  $('linklist').replaceChildren(
    ...r.apps.filter(a => a.common || a.installed || a.added).map(a => { const on = r.connected.includes(a.name), todo = !on && !a.added; return row(a.name, on ? '연결됨' : a.added ? '등록됨' : '', [todo && copy('명령 복사', a.command, `복사했습니다. 터미널에 붙여 넣으세요.`), todo && a.can && el('button', { textContent: busy === a.id ? '등록하는 중' : '연결', disabled: !!busy, onclick: () => link(a) })], on) }),
    ...others.map(n => row(n, '연결됨', [], true)),
    row('다른 AI', '', [copy('안내문 복사', r.invite, '복사했습니다. 쓰는 AI에게 붙여 넣으세요.')]))
}
async function link(a) {
  busy = a.id; showAI()
  try { await api('connect/' + a.id, { method: 'POST' }); $('linksay').textContent = `${a.name}에 등록했습니다. ${a.installed ? '새 대화부터 쓸 수 있습니다.' : `이 맥에서 ${a.name} 명령은 못 찾았습니다. 앱을 쓰면 껐다 켜고, 아직이면 설치한 뒤 바로 쓸 수 있습니다.`}` } catch (e) { $('linksay').textContent = e.message }
  busy = ''; showAI()
}
$('ai').onclick = () => { $('linksay').textContent = ''; $('link').showModal(); showAI() }
$('linkclose').onclick = () => $('link').close()
showAI(); setInterval(() => { if (!S.current && !document.hidden) showAI() }, 20000)

export { showAI }
