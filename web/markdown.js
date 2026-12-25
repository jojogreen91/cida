// 마크다운을 화면 요소로 바꾼다. 글은 늘 글자로만 넣어서(innerHTML을 안 쓴다) 문서에 무엇이 적혀 있어도 실행되지 않는다
import { el } from './core.js'

const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!\[([^\]\n]*)\]\((?:<([^>\n]+)>|((?:[^()\n]|\([^()\n]*\))+?))(?:\s+"[^"\n]*")?\)|\[((?:[^[\]\n]|\[[^\]\n]*\])+)\]\((?:<([^>\n]+)>|((?:[^()\n]|\([^()\n]*\))+?))(?:\s+"[^"\n]*")?\)|<?(https?:\/\/[^\s<>]+)>?|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*]*?[^\s*])\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])|\\([!-/:-@[-`{-~])| *<br *\/?> *| {2,}\n/u
export function inline(text, to) { // to: { link(주소, 요소), image(주소, 설명) }
  const out = []; let m
  while ((m = INLINE.exec(text))) {
    if (m.index) out.push(text.slice(0, m.index)); let rest = text.slice(m.index + m[0].length); const [all, , code, alt, src1, src2, name, to1, to2, bare, bold, strike, italic, italic2, plain] = m
    if (code != null) out.push(el('code', { textContent: code }))
    else if (alt != null) out.push(to.image((src1 || src2).trim(), alt))
    else if (name != null) out.push(to.link((to1 || to2).trim(), el('a', {}, ...inline(name, to))))
    else if (bare) { let url = bare.replace(/[.,!?;:'"*]+$/, ''); while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1); if (!all.endsWith('>')) rest = bare.slice(url.length) + rest; out.push(to.link(url, el('a', { textContent: url }))) }
    else if (bold) out.push(el('strong', {}, ...inline(bold, to)))
    else if (strike) out.push(el('s', {}, ...inline(strike, to)))
    else if (italic || italic2) out.push(el('em', {}, ...inline(italic || italic2, to)))
    else out.push(plain ?? el('br'))
    text = rest
  }
  if (text) out.push(text); return out
}

const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?: +(.*)|)$/, RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/, HEAD = /^ {0,3}(#{1,6})(?: +(.*?))?(?: +#+)? *$/, FENCE = /^ {0,3}(`{3,}|~{3,})/, SPLIT = /^ *\|?(?: *:?-+:? *\|)+(?: *:?-+:? *)?$/
const cells = line => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(x => x.trim().replaceAll('\\|', '|'))
export function markdown(text, to) { return blocks(text.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'), to) }
function blocks(lines, to) {
  const out = []; let n = 0
  const starts = k => HEAD.test(lines[k]) || FENCE.test(lines[k]) || RULE.test(lines[k]) || /^ {0,3}>/.test(lines[k]) || ITEM.test(lines[k]) || table(k)
  const table = k => lines[k].includes('|') && lines[k + 1] != null && SPLIT.test(lines[k + 1])
  while (n < lines.length) {
    const line = lines[n]; let m
    if (!line.trim()) { n++; continue }
    if ((m = FENCE.exec(line))) { const body = []; n++; while (n < lines.length && !(lines[n].trim().startsWith(m[1]) && !lines[n].trim().replaceAll(m[1][0], ''))) body.push(lines[n++]); n++; out.push(el('pre', { textContent: body.join('\n') })); continue }
    if ((m = HEAD.exec(line))) { out.push(el('h' + m[1].length, {}, ...inline(m[2] || '', to))); n++; continue }
    if (RULE.test(line)) { out.push(el('hr')); n++; continue }
    if (/^ {0,3}>/.test(line)) { const body = []; while (n < lines.length && lines[n].trim() && (/^ {0,3}>/.test(lines[n]) || !starts(n))) body.push(lines[n++].replace(/^ {0,3}> ?/, '')); out.push(el('blockquote', {}, ...blocks(body, to))); continue }
    if (table(n)) {
      const head = cells(line), side = cells(lines[n + 1]).map(x => /^:-*:$/.test(x) ? 'center' : /-:$/.test(x) ? 'right' : ''), row = (tag, list) => el('tr', {}, ...head.map((_, k) => { const c = el(tag, {}, ...inline(list[k] || '', to)); if (side[k]) c.style.textAlign = side[k]; return c }))
      const body = []; n += 2; while (n < lines.length && lines[n].includes('|') && lines[n].trim()) body.push(row('td', cells(lines[n++])))
      out.push(el('div', { className: 'table' }, el('table', {}, el('thead', {}, row('th', head)), el('tbody', {}, ...body)))); continue
    }
    if ((m = ITEM.exec(line))) {
      const deep = m[1].length, ordered = /\d/.test(m[2]), list = el(ordered ? 'ol' : 'ul'); if (ordered) list.start = parseInt(m[2])
      while (n < lines.length && (m = ITEM.exec(lines[n])) && !RULE.test(lines[n]) && m[1].length <= deep + 1 && m[1].length >= deep && /\d/.test(m[2]) === ordered) {
        const body = [m[3] || ''], pad = m[1].length + m[2].length + 1; n++
        while (n < lines.length) { // 들여 쓴 줄은 이 항목 안의 것이다
          if (!lines[n].trim()) { const next = lines.slice(n).find(x => x.trim()); if (next && /^ */.exec(next)[0].length >= Math.min(pad, deep + 2)) { body.push(''); n++; continue } break }
          const lead = /^ */.exec(lines[n])[0].length
          if (lead >= Math.min(pad, deep + 2)) body.push(lines[n++].slice(Math.min(lead, pad))); else if (lines[n - 1].trim() && !starts(n)) body.push(lines[n++].trim()); else break
        }
        const todo = /^\[([ xX])\] +/.exec(body[0]); if (todo) body[0] = body[0].slice(todo[0].length)
        const kids = blocks(body, to), li = el('li', {}, ...(kids[0]?.tagName === 'P' ? [...kids[0].childNodes, ...kids.slice(1)] : kids)); if (todo) { li.className = todo[1] === ' ' ? 'todo' : 'todo did'; li.prepend(el('i', { role: 'img', ariaLabel: todo[1] === ' ' ? '할 일' : '끝남' })) }
        list.append(li); let k = n; while (k < lines.length && !lines[k].trim()) k++; if (k > n && k < lines.length && ITEM.test(lines[k]) && !RULE.test(lines[k])) n = k // 항목 사이의 빈 줄
      }
      out.push(list); continue
    }
    const body = [line.trimStart()]; n++; while (n < lines.length && lines[n].trim() && !starts(n)) body.push(lines[n++].trimStart()); out.push(el('p', {}, ...inline(body.join('\n'), to)))
  }
  return out
}
