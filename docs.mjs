// 프로젝트의 문서: 이 영상에 대한 글과 자료 중 영상에 직접 쓰지 않는 것. 프로젝트의 docs/에 산다. 종류는 정해 두지 않는다.
// 덮어쓰거나 지우기 전의 것은 history/docs/에 남긴다.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { MEDIA, DOC_TEXT, docKind, fail } from './lib.mjs'
import { writeFile } from './store.mjs'
import { addFile } from './media.mjs'

const FILES = new Set([...DOC_TEXT, '.pdf', ...MEDIA]), LIMIT = 1e6, ext = f => path.extname(f).toLowerCase(), isText = f => DOC_TEXT.includes(ext(f))
const PART = /^[\p{L}\p{N}(][\p{L}\p{N} ._()&+,'-]{0,79}$/u
export const docsDir = dir => path.join(dir, 'docs')
const tidy = given => String(given).normalize('NFC').split('/').map(x => x.trim()).filter(Boolean)
function parts(given) { if (/^[/~]/.test(String(given).trim())) throw fail(400, '전체 경로가 아니라 "이름.md"로 적어 주세요'); const list = tidy(given); if (list[0] === 'docs') list.shift(); if (list.some(x => x.startsWith('.'))) throw fail(400, '문서 폴더 밖이나 숨은 파일은 쓸 수 없습니다'); return list }

function place(given) { // 새로 쓰는 문서의 자리: "이름.md"나 "폴더/이름.md"
  const list = parts(given), name = list.at(-1) || ''
  if (!name || list.length > 2) throw fail(400, '문서는 "이름.md"로 적어 주세요. 묶어야 할 때만 "폴더/이름.md"로 폴더를 한 겹 씁니다')
  if (!FILES.has(ext(name))) list[list.length - 1] = name + '.md'
  if (!list.every(x => PART.test(x))) throw fail(400, '폴더와 문서 이름에는 글자, 숫자, 띄어쓰기만 써 주세요')
  return list.join('/')
}
export async function docFile(dir, given) { // 있는 문서의 진짜 파일. 링크를 타고 문서 폴더 밖으로 나가지 못한다
  const list = parts(given), root = await fsp.realpath(docsDir(dir)).catch(() => ''), none = () => fail(404, `'${list.join('/')}'라는 문서가 없습니다. list_docs로 확인해 주세요`)
  if (!root || !list.length) throw none()
  if (!FILES.has(ext(list.at(-1)))) list[list.length - 1] += '.md'
  const file = path.join(root, ...list), real = await fsp.realpath(file).catch(() => { throw none() })
  if (!real.startsWith(root + path.sep) || !(await fsp.stat(real)).isFile()) throw none()
  return { doc: list.join('/'), file: real }
}
export async function listDocs(dir) {
  const root = docsDir(dir), out = []
  async function walk(at, rel) {
    for (const d of await fsp.readdir(at, { withFileTypes: true }).catch(() => [])) {
      if (d.name.startsWith('.')) continue; const file = path.join(at, d.name), doc = [...rel, d.name.normalize('NFC')]
      if (d.isDirectory()) { if (doc.length < 5) await walk(file, doc) } else if (d.isFile() && FILES.has(ext(d.name))) { const st = await fsp.stat(file).catch(() => null); if (st) out.push({ doc: doc.join('/'), folder: rel.join('/'), kind: docKind(d.name), bytes: st.size, changed: st.mtime.toISOString() }) }
    }
  }
  await walk(root, [])
  return out.sort((a, b) => a.folder.localeCompare(b.folder, 'ko', { numeric: true }) || (b.kind === 'text') - (a.kind === 'text') || a.doc.localeCompare(b.doc, 'ko', { numeric: true }))
}
async function kept(dir, doc) { const to = path.join(dir, 'history', 'docs'); await fsp.mkdir(to, { recursive: true }); const when = new Date().toISOString().replace(/[:.]/g, '-'), name = doc.replaceAll('/', ' '); let file = path.join(to, `${when} ${name}`); for (let n = 2; fs.existsSync(file); n++) file = path.join(to, `${when}-${n} ${name}`); return file } // 같은 순간에 두 번 고쳐도 앞의 것을 덮지 않는다
function checkText(text) { if (!text.trim()) throw fail(400, '빈 문서는 저장하지 않습니다'); if (Buffer.byteLength(text) > LIMIT) throw fail(413, '문서가 너무 깁니다. 여러 문서로 나눠 주세요'); return text.endsWith('\n') ? text : text + '\n' }

export async function readDoc(dir, given) {
  const { doc, file } = await docFile(dir, given), st = await fsp.stat(file); if (isText(file) && st.size > LIMIT) throw fail(413, '문서가 너무 커서 열 수 없습니다')
  return { doc, kind: docKind(file), changed: st.mtime.toISOString(), file, ...(isText(file) && { text: await fsp.readFile(file, 'utf8') }) }
}
export async function writeDoc(dir, given, text, overwrite) {
  const doc = place(given), file = path.join(docsDir(dir), doc), old = await docFile(dir, doc).catch(() => null); if (!isText(doc)) throw fail(400, '글은 .md나 .txt로 저장합니다. 이미지나 PDF는 add_doc으로 넣어 주세요')
  if (old && !overwrite) throw fail(409, `${doc}가 이미 있습니다. 일부만 고치려면 edit_doc을, 전부 새로 쓰려면 read_doc으로 읽은 뒤 overwrite를 켜 주세요`)
  const next = checkText(text); if (old) await fsp.copyFile(old.file, await kept(dir, doc))
  await fsp.mkdir(path.dirname(file), { recursive: true }); await writeFile(old?.file || file, next); return doc
}
export async function editDoc(dir, given, { find, replace, append }) {
  const { doc, file, text } = await readDoc(dir, given); if (text == null) throw fail(400, '글로 된 문서만 고칠 수 있습니다')
  if ((find == null) === (append == null)) throw fail(400, 'find와 replace를 같이 적거나, append만 적어 주세요')
  let next
  if (append != null) next = text.replace(/\n*$/, '\n\n') + append
  else {
    if (replace == null) throw fail(400, 'find를 무엇으로 바꿀지 replace에 적어 주세요. 지우려면 빈 글을 적습니다')
    const n = find ? text.split(find).length - 1 : 0; if (n !== 1) throw fail(409, n ? `find와 같은 글이 ${n}곳에 있습니다. 앞뒤를 더 넣어 한 곳만 가리키게 해 주세요` : 'find와 같은 글이 없습니다. read_doc으로 다시 읽고 그대로 옮겨 적어 주세요')
    next = text.split(find).join(replace)
  }
  next = checkText(next); if (next !== text) { await fsp.copyFile(file, await kept(dir, doc)); await writeFile(file, next) }
  return doc
}
export async function moveDoc(dir, given, to) {
  const { doc, file } = await docFile(dir, given), next = place(ext(to) === ext(file) ? to : to + path.extname(file)), out = path.join(docsDir(dir), next)
  if (next === doc) return doc
  const there = fs.statSync(out, { throwIfNoEntry: false }); if (there && there.ino !== fs.statSync(file).ino) throw fail(409, `${next}가 이미 있습니다. 다른 이름으로 해 주세요`)
  await fsp.mkdir(path.dirname(out), { recursive: true }); await fsp.rename(file, out); await sweep(dir, file); return next
}
export async function removeDoc(dir, given) { const { doc, file } = await docFile(dir, given), to = await kept(dir, doc); await fsp.rename(file, to); await sweep(dir, file); return { doc, kept: to } }
async function sweep(dir, file) { const at = path.dirname(file); if (at !== await fsp.realpath(docsDir(dir))) await fsp.rmdir(at).catch(() => {}) } // 비게 된 폴더만 치운다. 뭔가 있으면 rmdir이 실패한다
export async function addDoc(dir, from, name, folder) {
  if (!path.isAbsolute(from) || !FILES.has(ext(from))) throw fail(400, '이미지, PDF, 영상, 소리, .md, .txt 파일의 전체 경로를 적어 주세요')
  if (!fs.statSync(from, { throwIfNoEntry: false })?.isFile()) throw fail(404, '그 파일이 없습니다')
  const e = path.extname(from), doc = place(`${folder ? folder + '/' : ''}${name ? path.basename(name, path.extname(name) === e ? e : '') + e : path.basename(from).replace(/[^\p{L}\p{N} ._()&+,'-]/gu, '_').replace(/^[^\p{L}\p{N}(]+/u, '') || '자료' + e}`), at = path.dirname(doc)
  return path.join(at, await addFile(path.join(docsDir(dir), at), path.basename(doc), fs.createReadStream(from)))
}
