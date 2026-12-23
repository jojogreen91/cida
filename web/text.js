// 자막 하나를 그린다. 미리보기와 렌더링이 이 파일과 style.css를 같이 써서 모양이 똑같다.
//
// 모양은 세 겹이고 뒤의 것이 이긴다: 기본값 < 프로젝트의 styles[item.style] < item.look < 줄마다 적은 값
// 크기(size)는 화면 너비가 project.width일 때의 픽셀, 그림자·외곽선·띠는 글자 크기의 배수(em), 위치 x, y는 화면의 0~1.
const TEXT_LOOK = {
  font: 'Pretendard', fontKo: null, // font에 없는 글자(영어 글꼴의 한글)는 fontKo로 그린다. 비우면 Pretendard
  weight: 700, size: 80, color: '#ffffff', spacing: -.01, lineHeight: 1.25, opacity: 1,
  x: .5, y: .84, align: 'center', // align은 x에 글자의 어디를 맞출지: left, center, right. y는 글자 덩어리의 가운데
  shadow: { x: 0, y: .06, blur: .12, color: '#000000aa' }, // 없애려면 null
  stroke: null, // 외곽선 { width: .06, color: '#000000' }
  box: null, // 뒤에 까는 띠 { color: '#00000099', x: .55, y: .18, radius: .25 }
}
const TEXT_BOX = { color: '#00000099', x: .55, y: .18, radius: .25 }, TEXT_STROKE = { width: .06, color: '#000000' }
function textLook(item, project) {
  const look = { ...TEXT_LOOK, ...project.styles?.[item.style], ...item.look }
  if (look.box) look.box = { ...TEXT_BOX, ...(look.box === true ? {} : look.box) }
  if (look.stroke) look.stroke = { ...TEXT_STROKE, ...(look.stroke === true ? {} : look.stroke) }
  if (look.shadow) look.shadow = { ...TEXT_LOOK.shadow, ...(look.shadow === true ? {} : look.shadow) }
  return look
}
function textFonts(item, project) { const base = textLook(item, project); return item.lines.flatMap(l => [l.font ?? base.font, l.fontKo ?? base.fontKo, 'Pretendard'].filter(Boolean).map(font => ({ font, weight: l.weight ?? base.weight, text: l.text }))) }
function textNode(item, project) {
  const base = textLook(item, project), box = document.createElement('div')
  box.style.left = base.x * 100 + '%'; box.style.top = base.y * 100 + '%'; box.style.textAlign = base.align; box.style.opacity = base.opacity
  box.style.transform = `translate(${{ left: 0, center: -50, right: -100 }[base.align]}%, -50%)`
  for (const line of item.lines) {
    const k = { ...base, ...line }, row = document.createElement('p'), s = document.createElement('span'); s.textContent = line.text || ' '
    row.style.fontSize = s.style.fontSize = k.size / project.width * 100 + 'cqw'; row.style.lineHeight = k.lineHeight
    s.style.fontFamily = [k.font, k.fontKo, 'Pretendard'].filter(Boolean).map(f => JSON.stringify(f)).join(', '); s.style.fontWeight = k.weight; s.style.color = k.color; s.style.letterSpacing = k.spacing + 'em'
    if (k.shadow) s.style.textShadow = `${k.shadow.x}em ${k.shadow.y}em ${k.shadow.blur}em ${k.shadow.color}`
    if (k.stroke) { s.style.webkitTextStroke = `${k.stroke.width * 2}em ${k.stroke.color}`; s.style.paintOrder = 'stroke fill' }
    if (k.box) { s.style.background = k.box.color; s.style.padding = `${k.box.y}em ${k.box.x}em`; s.style.borderRadius = k.box.radius + 'em' }
    row.append(s); box.append(row)
  }
  return box
}
