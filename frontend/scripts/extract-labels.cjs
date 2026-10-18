// Collects every user-facing English label from the frontend (and server error messages) so they can be served by the
// label service. Run: node scripts/extract-labels.cjs > labels.json
// Output: { "labels": [...plain strings], "patterns": [...strings with {0} {1} placeholders] }
const ts = require('typescript')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..', 'src')
const labels = new Set()
const patterns = new Set()

const looksLikeText = s => {
  const t = s.trim()
  if (t.length < 2 || !/[a-z]/.test(t)) return false
  if (/^(https?:|\/|\.|#|--|var\(|rgba?\(|color-mix)/.test(t)) return false
  if (/[{};=<>]|=>|\bpx\b|^\w+\.\w+(\.\w+)*$/.test(t)) return false // code, css, i18n keys like nav.queue
  if (/^[a-z]+([A-Z][a-z]*)*$/.test(t) && !/^[A-Z]/.test(t)) return false // camelCase identifiers
  if (/^[a-z0-9_-]+$/.test(t)) return false // ids, css classes, enum-ish
  if (/^[\w-]+( [\w-]+)*$/.test(t) && /(^| )(btn|card|row|tab|badge|small|muted|bold|field|full|stack|grid|mono|chip|spacer|active|secondary|ghost|sm|lg)( |$)/.test(t)) return false // classNames
  return true
}

function add(text) {
  const t = text.replace(/\s+/g, ' ').trim()
  if (looksLikeText(t)) labels.add(t)
}

function walk(node, file) {
  if (ts.isJsxText(node)) add(node.getText())
  else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent
    const skip = p && (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || (ts.isJsxAttribute(p) && ['className', 'to', 'href', 'type', 'key', 'value', 'name', 'src', 'id', 'storageKey', 'exportName', 'inputMode', 'rel', 'target'].includes(p.name.getText()))
      || (ts.isPropertyAssignment(p) && ['key', 'to', 'type', 'icon', 'perm', 'module', 'phase', 'code', 'className', 'fontWeight', 'color', 'background'].includes(p.name.getText()) && p.initializer === node)
      || ts.isElementAccessExpression(p) || ts.isCaseClause(p) || (ts.isBinaryExpression(p) && /===|!==/.test(p.operatorToken.getText())))
    if (!skip) add(node.text)
  } else if (ts.isTemplateExpression(node)) {
    // `Booked ${name} at ${time}` -> "Booked {0} at {1}"
    let s = node.head.text
    node.templateSpans.forEach((sp, i) => { s += `{${i}}` + sp.literal.text })
    const plain = s.replace(/\{\d+\}/g, ' ')
    if (looksLikeText(plain) && /[a-z]{3}/.test(plain)) patterns.add(s.replace(/\s+/g, ' ').trim())
  }
  ts.forEachChild(node, n => walk(n, file))
}

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? files(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : [])
}
for (const f of files(root)) {
  const src = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  walk(src, f)
}

// Server messages shown to users (errors and conflicts).
const javaRoot = path.join(__dirname, '..', '..', 'backend', 'src', 'main', 'java')
const jfiles = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(x => x.isDirectory() ? jfiles(path.join(d, x.name)) : x.name.endsWith('.java') ? [path.join(d, x.name)] : [])
for (const f of jfiles(javaRoot)) {
  const src = fs.readFileSync(f, 'utf8')
  for (const m of src.matchAll(/(?:ResponseStatusException\(\s*HttpStatus\.\w+,\s*|bad\(|conflict\(|deny\(res, \d+, )((?:"(?:[^"\\]|\\.)*"\s*(?:\+\s*[^"+()]+(?:\([^)]*\))?\s*\+?\s*)?)+)\)/g)) {
    const parts = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => x[1])
    const holes = m[1].split(/"(?:[^"\\]|\\.)*"/).filter(x => x.replace(/[\s+]/g, '').length).length
    if (holes === 0 && parts.length === 1) add(parts[0])
    else {
      let i = 0
      const s = m[1].split(/("(?:[^"\\]|\\.)*")/).map(seg => /^"/.test(seg) ? JSON.parse(seg) : seg.replace(/[\s+]/g, '') ? `{${i++}}` : '').join('')
      if (/[a-z]{3}/.test(s.replace(/\{\d+\}/g, ''))) patterns.add(s.replace(/\s+/g, ' ').trim())
    }
  }
}

// Demo/seed data (quoted strings in the SQL migrations) is patient data, not labels.
const migDir = path.join(__dirname, '..', '..', 'backend', 'src', 'main', 'resources', 'db', 'migration')
const seed = new Set()
for (const f of fs.readdirSync(migDir).filter(x => x.endsWith('.sql'))) {
  for (const m of fs.readFileSync(path.join(migDir, f), 'utf8').matchAll(/'((?:[^']|'')*)'/g)) seed.add(m[1].replace(/''/g, "'").trim())
}
// Sample records used in print-template previews are demo data too.
for (const [file, marker] of [['printDocs.tsx', 'export const SAMPLE'], ['otPrint.tsx', 'export const OT_SAMPLE']]) {
  const src = fs.readFileSync(path.join(root, 'app', file), 'utf8').split(marker)[1] ?? ''
  for (const m of src.matchAll(/'((?:[^'\\]|\\.)*)'/g)) seed.add(m[1].replace(/\\'/g, "'"))
}
const junk = /(\d+px|Content-Type|application\/|linear-gradient|color-mix|^Bearer|\$\{|mm$|^\d)/
const keep = s => !seed.has(s) && !junk.test(s)
const out = { labels: [...labels].filter(keep).sort(), patterns: [...patterns].filter(keep).sort() }

if (process.argv.includes('--write')) {
  // Add new labels to the English bundle so they show up in Settings → Language for every language.
  const bundle = path.join(__dirname, '..', '..', 'backend', 'src', 'main', 'resources', 'i18n', 'messages_en.json')
  const en = JSON.parse(fs.readFileSync(bundle, 'utf8'))
  let added = 0
  for (const k of [...out.labels, ...out.patterns]) if (!(k in en)) { en[k] = k; added++ }
  fs.writeFileSync(bundle, JSON.stringify(en, null, 2) + '\n')
  console.log(`Added ${added} new labels to messages_en.json (${Object.keys(en).length} total).`)
} else {
  console.log(JSON.stringify(out, null, 1))
}
