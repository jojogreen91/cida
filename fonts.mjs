// 글꼴 목록 만들기: web/fonts/<폴더>/ 안의 글꼴을 읽어 web/fonts.json(목록)과 web/fonts.css(불러오기)를 만든다.
// 새 글꼴은 폴더를 만들어 글꼴 파일과 라이선스 파일을 같이 넣고 `node fonts.mjs`를 실행한다.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
const DIR = path.join(import.meta.dirname, 'web', 'fonts'), list = [], css = []
const KIND = { SANS_SERIF: '고딕', SERIF: '명조', DISPLAY: '장식', HANDWRITING: '손글씨', MONOSPACE: '고정폭' }
const FC = { 0: 100, 40: 200, 50: 300, 55: 350, 80: 400, 100: 500, 180: 600, 200: 700, 205: 800, 210: 900 } // fontconfig 굵기 -> CSS 굵기
const KO = { 'Asta Sans': '아스타 산스', 'Bagel Fat One': '베이글팻', Diphylleia: '산하엽', 'Do Hyeon': '도현', Dongle: '동글', Gaegu: '개구', 'Gasoek One': '가석', 'Gowun Batang': '고운바탕', 'Gowun Dodum': '고운돋움', 'Grandiflora One': '그란디플로라', Hahmlet: '함렛', 'IBM Plex Sans KR': '아이비엠 플렉스 산스', Jua: '주아', 'Kirang Haerang': '기랑해랑', 'Moirai One': '모이라이', 'Noto Sans KR': '본고딕', 'Noto Serif KR': '본명조', Orbit: '오빗', Pretendard: '프리텐다드', Sunflower: '해바라기', 'Yeon Sung': '연성',
  Inter: '인터', Roboto: '로보토', 'Open Sans': '오픈 산스', Montserrat: '몬세라트', Poppins: '포핀스', Lato: '라토', Raleway: '랄레웨이', 'DM Sans': '디엠 산스', 'Work Sans': '워크 산스', Manrope: '맨로프', Outfit: '아웃핏', 'Space Grotesk': '스페이스 그로테스크', Oswald: '오스왈드', 'Bebas Neue': '베바스 노이에', Anton: '안톤', 'Archivo Black': '아르키보 블랙', 'Playfair Display': '플레이페어', Merriweather: '메리웨더', Lora: '로라', 'EB Garamond': '이비 가라몬드', 'Cormorant Garamond': '코모란트 가라몬드', 'DM Serif Display': '디엠 세리프', 'Abril Fatface': '아브릴 팻페이스', Righteous: '라이처스', Bangers: '뱅어스', Pacifico: '퍼시피코', 'Dancing Script': '댄싱 스크립트', Caveat: '카비앗', 'Permanent Marker': '퍼머넌트 마커', Lobster: '로브스터', 'Space Mono': '스페이스 모노' } // 부르기 쉬운 이름
for (const folder of fs.readdirSync(DIR).sort()) {
  const dir = path.join(DIR, folder); if (!fs.statSync(dir).isDirectory()) continue
  const files = fs.readdirSync(dir).filter(f => /\.(ttf|otf|woff2)$/i.test(f)), meta = fs.existsSync(path.join(dir, 'METADATA.pb')) ? fs.readFileSync(path.join(dir, 'METADATA.pb'), 'utf8') : ''
  const license = fs.readdirSync(dir).find(f => /^(OFL|LICENSE)/i.test(f)) || null, weights = new Set(), names = new Set(); let family = /^name: "([^"]+)"/m.exec(meta)?.[1]
  for (const f of files) {
    const rows = execFileSync('fc-scan', ['--format', '%{family}|%{weight}|%{variable}\n', path.join(dir, f)], { encoding: 'utf8' }).trim().split('\n').map(r => r.split('|'))
    rows[0][0].split(',').forEach(n => names.add(n.trim())); family ||= rows[0][0].split(',')[0].replace(/ (Thin|ExtraLight|Light|Medium|SemiBold|ExtraBold|Black)$/, '')
    const range = /tag: "wght"\s*min_value: ([\d.]+)\s*max_value: ([\d.]+)/.exec(meta), url = `fonts/${folder}/${encodeURIComponent(f)}`
    let w; if (/\[.*wght.*\]/.test(f) && range) { w = `${Number(range[1])} ${Number(range[2])}`; for (let n = Math.ceil(range[1] / 100) * 100; n <= range[2]; n += 100) weights.add(n) }
    else { w = Number(new RegExp(`weight: (\\d+)\\s*filename: "${f.replace(/[.[\]]/g, '\\$&')}"`).exec(meta)?.[1]) || FC[Math.round(Number(rows[0][1]))] || 400; weights.add(w) }
    css.push(`@font-face { font-family: ${JSON.stringify(family)}; font-weight: ${w}; font-display: block; src: url("${url}") }`)
  }
  if (!files.length) continue
  const korean = !meta || /subsets: "korean"/.test(meta) // 한글이 들어 있는지
  list.push({ family, lang: korean ? 'ko' : 'en', ko: KO[family] || [...names].find(n => /[가-힣]/.test(n)) || null, kind: family === 'Nanum Gothic Coding' ? '고정폭' : KIND[/^category: "([^"]+)"/m.exec(meta)?.[1]] || '고딕', weights: [...weights].sort((a, b) => a - b), license: license && `fonts/${folder}/${license}` })
}
list.sort((a, b) => a.family.localeCompare(b.family))
fs.writeFileSync(path.join(DIR, '..', 'fonts.json'), JSON.stringify(list, null, 1) + '\n'); fs.writeFileSync(path.join(DIR, '..', 'fonts.css'), '/* fonts.mjs가 만든 파일. 직접 고치지 않는다 */\n' + css.join('\n') + '\n')
console.log(`${list.length}가지, 파일 ${css.length}개`)
