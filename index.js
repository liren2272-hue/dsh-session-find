/**
 * Host half of `@local/dsh-session-find`.
 *
 * Owns the cross-conversation full-text index and keeps it warm:
 *  - exports every past conversation body to a JSONL corpus,
 *  - builds the Go bitmap inverted index over that corpus,
 *  - keeps one `session-find-engine server` child alive and answers queries in ~1ms,
 *  - exposes POST /dsh-session-find/search for the client half.
 */
import { createReadStream, readFileSync, readdirSync } from "node:fs"
import { mkdir, readdir, stat, writeFile } from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { execFileSync, spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import zlib from "node:zlib"
import { fuzzyMatch, makeSnippet } from "./fuzzy_match.js"

export const name = "dsh-session-find"
export const inject = []

const ROUTE = "/dsh-session-find/search"
const STATUS_ROUTE = "/dsh-session-find/status"

const PAGE_ROUTE = "/dsh-session-find/page"
const OPEN_ROUTE = "/dsh-session-find/open"
// The Host session list lives in the renderer, so the client posts its snapshot
// here and this route answers with the three views of one id side by side.
const PROBE_ROUTE = "/dsh-session-find/probe"
// ---------------------------------------------------------------------------
// Open a non-session hit in the OS default handler. Sessions are opened by the
// client through uiWorkspace.openSession(); memories, project documents and
// runtime memory have no in-app viewer, so they fall back to the shell.
// ---------------------------------------------------------------------------

// Documents keep their real path here while exportCorpus runs, so the open
// route can resolve `document:<id>` without re-reading index.json.
const documentPaths = new Map()

function documentFile(home, doc) {
  const candidates = [doc.path, doc.filename, join("documents", String(doc.filename || ""))]
    .filter((x) => typeof x === "string" && x !== "")
  for (const rel of candidates) {
    const full = rel.startsWith("/") || /^[A-Za-z]:/.test(rel) ? rel : join(home, rel)
    try { readFileSync(full, "utf8"); return full } catch { /* try the next candidate */ }
  }
  return null
}

function resolveOpenPath(sid) {
  const raw = String(sid || "")
  if (raw.startsWith("runtime:")) {
    const name = raw.slice("runtime:".length)
    if (!/^[A-Za-z0-9._-]+$/.test(name)) return null
    const full = join(memoryHome(), "runtime", name)
    try { readFileSync(full, "utf8"); return full } catch { return null }
  }
  if (raw.startsWith("document:")) return documentPaths.get(raw.slice("document:".length)) || null
  return null
}

function openInShell(target) {
  const file = String(target)
  // execFileSync with an argv array: no shell parsing, so a path with spaces or
  // quotes can never turn into a second command.
  if (process.platform === "win32") execFileSync("cmd", ["/c", "start", "", file], { stdio: "ignore", windowsHide: true })
  else if (process.platform === "darwin") execFileSync("open", [file], { stdio: "ignore" })
  else execFileSync("xdg-open", [file], { stdio: "ignore" })
}

const PAGE_HTML = (function () {
  const q = String.fromCharCode(34)
  const style = [
    "body{margin:0;font:14px/1.6 system-ui;background:#111;color:#eee}",
    "input{width:100%;box-sizing:border-box;padding:10px 14px;font-size:16px;background:#1b1b1b;color:#eee;border:0;border-bottom:1px solid #333;outline:0}",
    ".r{padding:10px 14px;border-bottom:1px solid #222;cursor:pointer}.r:hover{background:#1e1e1e}",
    ".t{color:#8ab4f8;font-weight:600}.s{color:#aaa;white-space:pre-wrap;font-size:12px;margin-top:4px}",
    "#st{padding:6px 14px;color:#888;font-size:12px}",
  ].join("")
  const head = [
    "<!doctype html><html lang=zh><meta charset=utf-8><title>跨会话全文搜索</title>",
    "<style>" + style + "</style>",
    "<input id=q placeholder=" + q + "输入关键词，跨全部历史会话检索" + q + " autofocus>",
    "<div id=st></div><div id=list></div>",
  ].join("")
  const script = [
    "var q=document.getElementById(" + q + "q" + q + "),st=document.getElementById(" + q + "st" + q + "),list=document.getElementById(" + q + "list" + q + ");",
    "var timer=null;",
    "function esc(s){return String(s).replace(/[&<>]/g,function(c){return {\"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\"}[c]})}",
    "function run(){var v=q.value.trim();if(!v){st.textContent=" + q + q + ";list.innerHTML=" + q + q + ";return}",
    "st.textContent=" + q + "搜索中…" + q + ";",
    "fetch(" + q + ROUTE + q + ",{method:" + q + "POST" + q + ",headers:{" + q + "content-type" + q + ":" + q + "application/json" + q + "},body:JSON.stringify({query:v,limit:30})})",
    ".then(function(r){return r.json()}).then(function(d){",
    "if(d.warmup){st.textContent=" + q + "索引构建中，请稍候…" + q + ";return}",
    "st.textContent=(d.items||[]).length+" + q + " 条结果 / " + q + "+(d.ms||0)+" + q + " ms / " + q + "+d.docs+" + q + " 篇会话" + q + ";",
    "list.innerHTML=(d.items||[]).map(function(it){return " + q + "<div class=r><div class=t>" + q + "+esc(it.Title||it.Sid)+" + q + "</div><div class=s>" + q + "+esc(String(it.Snippet||" + q + q + ").replace(/>>>|<<</g," + q + q + "))+" + q + "</div></div>" + q + "}).join(" + q + q + ")",
    "}).catch(function(e){st.textContent=" + q + "失败: " + q + "+e})}",
    "q.addEventListener(" + q + "input" + q + ",function(){clearTimeout(timer);timer=setTimeout(run,150)});",
    "run();",
  ].join("")
  return head + "<script>" + script + "</" + "script></html>"
})()
const HERE = dirname(fileURLToPath(import.meta.url))
const NL = String.fromCharCode(10)

function dshHome(env) {
  const e = env || process.env
  const explicit = e.DSH_HOME
  if (typeof explicit === "string" && explicit.trim() !== "") return explicit
  return join(homedir(), ".dsh")
}

function dataDir(env) {
  const e = env || process.env
  const profile = e.DSH_PROFILE_DIR
  if (typeof profile === "string" && profile.trim() !== "") return join(profile, "data", "dsh-session-find")
  return join(dshHome(e), "dsh-session-find")
}

function textOfContent(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== "object") continue
    if (typeof block.text === "string") parts.push(block.text)
    else if (block.type === "tool-call" || block.type === "tool_use") {
      parts.push(String(block.name || "") + " " + JSON.stringify(block.arguments || block.input || {}))
    } else if (typeof block.reasoning === "string") parts.push(block.reasoning)
  }
  return parts.join(NL)
}

function extractSession(file, sidFallback) {
  let raw
  try { raw = readFileSync(file) } catch { return null }
  let text = ""
  try {
    if (typeof zlib.zstdDecompressSync !== "function") return null
    text = zlib.zstdDecompressSync(raw).toString("utf8")
  } catch { return null }
  const parts = []
  let title = ""
  let sid = sidFallback
  for (const line of text.split(NL)) {
    if (line.trim() === "") continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (!row || typeof row !== "object") continue
    const data = row.data
    if (row.type === "session" && typeof row.id === "string" && row.id !== "") sid = row.id
    if (row.type === "session/title" && data && typeof data.title === "string" && title === "") title = data.title
    if (row.type === "user/message" && data) {
      const t = textOfContent(data.content)
      if (t !== "") parts.push("U: " + t)
    }
    if (row.type === "assistant/message" && data) {
      const msg = data.message || data
      const t = textOfContent(msg.content)
      if (t !== "") parts.push("A: " + t)
    }
  }
  const body = parts.join(NL)
  if (body.trim() === "") return null
  if (title.trim() === "") {
    const firstUser = parts.find((p) => p.startsWith("U: "))
    if (firstUser) title = firstUser.slice(3).replace(/\s+/g, " ").trim().slice(0, 40)
  }
  return { sid: sid, title: title, body: body }
}

const SOURCE_KINDS = ["session", "memory", "document", "runtime"]

// Mnemon idle-review / skill-review child sessions are machine-generated and
// nearly identical (394 of them), so they would crowd real conversations out of
// every result list. They are still indexed, just under their own source.
const AGENT_SID = /^mnemon-(review|run)-/

function memoryHome() {
  const explicit = process.env.MNEMON_HOME
  if (typeof explicit === "string" && explicit.trim() !== "") return explicit
  return join(homedir(), ".mnemon")
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")) } catch { return null }
}

function listFiles(dir, ext, depth) {
  const out = []
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { if (depth < 3) out.push(...listFiles(full, ext, depth + 1)); continue }
    if (entry.name.endsWith(ext)) out.push(full)
  }
  return out
}

// 记忆空间：~/.mnemon/data/<space>/mnemon.db 的 insights 表
function extractMemories() {
  const root = join(memoryHome(), "data")
  const rows = []
  for (const file of listFiles(root, "mnemon.db", 0)) {
    const space = file.split(/[\\/]/).slice(-2, -1)[0] || "default"
    let db = null
    try { db = new DatabaseSync(file, { readOnly: true }) } catch { db = null }
    if (db === null) continue
    try {
      const stmt = db.prepare("SELECT id, content, category, tags, entities, created_at FROM insights WHERE deleted_at IS NULL")
      for (const row of stmt.all()) {
        const text = [row.content, row.tags, row.entities, row.category].filter((x) => typeof x === "string" && x.trim() !== "").join(NL)
        if (text.trim() === "") continue
        rows.push({ sid: "memory:" + space + ":" + String(row.id), title: "记忆 · " + space + " · " + String(row.category || "general"), body: text, kind: "memory" })
      }
    } catch { /* 表结构不符则跳过 */ }
    try { db.close() } catch {}
  }
  return rows
}

// 项目文档：~/.mnemon/documents/index.json（元数据）+ 正文文件
function extractDocuments() {
  const home = memoryHome()
  const index = readJson(join(home, "documents", "index.json"))
  const rows = []
  const list = Array.isArray(index) ? index : (index && Array.isArray(index.documents) ? index.documents : [])
  for (const doc of list) {
    if (!doc || typeof doc !== "object") continue
    const id = String(doc.id || doc.filename || "")
    if (id === "") continue
    const parts = [String(doc.title || ""), String(doc.description || "")]
    const file = documentFile(home, doc)
    if (file !== null) {
      try { parts.push(readFileSync(file, "utf8")) } catch { /* unreadable: index the metadata only */ }
    }
    const body = parts.join(NL).trim()
    if (body === "") continue
    if (file !== null) documentPaths.set(id, file)
    rows.push({ sid: "document:" + id, title: "文档 · " + String(doc.title || id), body: body, kind: "document" })
  }
  return rows
}

// 运行时记忆：MEMORY.md / USER.md
function extractRuntime() {
  const dir = join(memoryHome(), "runtime")
  const rows = []
  for (const [name, label] of [["MEMORY.md", "运行时记忆"], ["USER.md", "用户画像"]]) {
    let text = ""
    try { text = readFileSync(join(dir, name), "utf8") } catch { continue }
    if (text.trim() === "") continue
    rows.push({ sid: "runtime:" + name, title: label + " · " + name, body: text, kind: "runtime" })
  }
  return rows
}

async function exportCorpus(outDir) {
  const root = join(dshHome(), "sessions")
  const byKind = { session: [], memory: [], document: [], runtime: [] }
  // sid → 会话所在的工作区目录（~/.dsh/sessions/<encoded cwd>/）。宿主只登记当前工作区的会话，
  // 所以这个字段决定了一条命中能不能直接跳过去。
  const workspaceOf = new Map()
  const walk = async (dir, depth) => {
    let entries = []
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (depth < 5) await walk(full, depth + 1); continue }
      if (!entry.name.endsWith(".zstd")) continue
      // The directory name carries a role prefix (session-, mnemon-review-v1-, ...);
      // the raw name decides the source, and the file header supplies the Host id.
      const dirName = dir.split(/[\\/]/).pop()
      // The Host session id is the one recorded in the file header
      // ("session-<uuid>"), NOT the bare trailing UUID: sessions.retain only
      // resolves ids it knows, and the prefix is part of that id.
      const doc = extractSession(full, dirName)
      // dsh-mnemon spawns one sub-agent Session per idle review (~400 of them here,
      // each titled "Mnemon · Idle review"). They are plugin bookkeeping, not the
      // user's conversations, so they are dropped before they reach the index.
      if (AGENT_SID.test(dirName)) continue
      if (doc !== null) {
        const rel = full.slice(root.length).split(/[\\/]/).filter(Boolean)
        if (rel.length >= 3) workspaceOf.set(doc.sid, rel[0])
        byKind.session.push(doc)
      }
    }
  }
  await walk(root, 0)
  try { byKind.memory = extractMemories() } catch (error) { console.warn("[session-find] memory export", error) }
  try { byKind.document = extractDocuments() } catch (error) { console.warn("[session-find] document export", error) }
  try { byKind.runtime = extractRuntime() } catch (error) { console.warn("[session-find] runtime export", error) }
  await mkdir(outDir, { recursive: true })
  const counts = {}
  for (const kind of SOURCE_KINDS) {
    const rows = byKind[kind]
    const payload = rows.map((r) => JSON.stringify({ sid: r.sid, title: r.title, body: r.body, kind: kind })).join(NL) + (rows.length > 0 ? NL : "")
    await writeFile(join(outDir, "corpus-" + kind + ".jsonl"), payload, "utf8")
    counts[kind] = rows.length
  }
  return { counts: counts, workspaceOf: workspaceOf }
}

class Engine {
  constructor(bin, indexPath) {
    this.bin = bin
    this.indexPath = indexPath
    this.child = null
    this.queue = []
    this.ready = null
  }
  start() {
    if (this.ready !== null) return this.ready
    this.ready = new Promise((resolve, reject) => {
      const child = spawn(this.bin, ["server", this.indexPath], { stdio: ["pipe", "pipe", "pipe"] })
      this.child = child
      const lines = createInterface({ input: child.stdout })
      lines.on("line", (line) => {
        const pending = this.queue.shift()
        if (!pending) return
        try { pending.resolve(JSON.parse(line)) } catch (error) { pending.reject(error) }
      })
      child.on("error", (error) => { this.ready = null; reject(error) })
      child.on("exit", () => { this.ready = null; this.child = null })
      resolve(child)
    })
    return this.ready
  }
  async query(request, limit) {
    await this.start()
    const child = this.child
    if (child === null) throw new Error("engine not running")
    const text = typeof request === "string" ? request : String(request.q || "")
    const kind = typeof request === "string" ? "all" : String(request.kind || "all")
    const line = JSON.stringify({ q: text.replace(/[\r\n]+/g, " "), kind: kind, limit: limit })
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve: resolve, reject: reject })
      child.stdin.write(line + NL)
    })
  }
  stop() {
    try { if (this.child) this.child.kill() } catch {}
    this.child = null
    this.ready = null
  }
}

function isOwner(peer) {
  try {
    return peer !== null && peer !== undefined && peer.principal !== null && peer.principal !== undefined && peer.principal.kind === "owner"
  } catch {
    return false
  }
}

function writeJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  response.end(body)
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on("data", (chunk) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks)))
    request.on("error", reject)
  })
}

/**
 * A build prints `kinds={...}` only when the engine understands the per-source
 * `kind` field; older engines silently index every document as a session.
 * Probe the binary once and prefer a staged `.new` build when the active one
 * predates the feature (the active file may be locked by a running server).
 */
function engineSupportsKinds(bin) {
  try {
    const out = execFileSync(bin, ["build", join(HERE, "engine", "kind-probe.jsonl"), join(HERE, "engine", "kind-probe.gob")], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] })
    return out.indexOf("kinds=") >= 0
  } catch {
    return false
  }
}

function resolveEngineBin() {
  const dir = join(HERE, "engine")
  const primary = join(dir, "session-find-engine.exe")
  // v3 answers {total, items} so the widget can show the real hit count. It is
  // a separate file because the primary binary is locked while the host runs.
  const staged = join(dir, "session-find-engine-v4.exe")
  try { if (engineSupportsKinds(staged)) return staged } catch {}
  try { if (engineSupportsKinds(primary)) return primary } catch {}
  return primary
}

function runBuild(bin, corpusFile, indexFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["build", corpusFile, indexFile], { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    child.stdout.on("data", (chunk) => { out += String(chunk) })
    child.on("exit", (code) => {
      if (code !== 0) { reject(new Error("build exit " + code + " " + out.slice(0, 200))); return }
      if (out.indexOf("kinds=") < 0) { reject(new Error("engine build lacks kind support: " + out.slice(0, 160))); return }
      resolve()
    })
    child.on("error", reject)
  })
}

export function apply(ctx) {
  const dir = dataDir()
  const corpusDir = join(dir, "corpus")
  const bin = resolveEngineBin()
  const engines = new Map()
  const state = { built: false, building: null, counts: {}, error: null, builtAt: 0, workspaceOf: new Map(), workspaceCounts: {} }
  const totalDocs = () => SOURCE_KINDS.reduce((sum, kind) => sum + (state.counts[kind] || 0), 0)

  const build = () => {
    if (state.building !== null) return state.building
    state.building = (async () => {
      try {
        const exported = await exportCorpus(corpusDir)
        const counts = exported.counts
        state.workspaceOf = exported.workspaceOf
        const wsCounts = {}
        for (const [sid, ws] of exported.workspaceOf) { void sid; wsCounts[ws] = (wsCounts[ws] || 0) + 1 }
        state.workspaceCounts = wsCounts
        const ready = []
        for (const kind of SOURCE_KINDS) {
          if ((counts[kind] || 0) === 0) continue
          const corpusFile = join(corpusDir, "corpus-" + kind + ".jsonl")
          const indexFile = join(corpusDir, "index-" + kind + ".gob")
          await runBuild(bin, corpusFile, indexFile)
          ready.push([kind, indexFile])
        }
        for (const engine of engines.values()) engine.stop()
        engines.clear()
        for (const [kind, indexFile] of ready) engines.set(kind, new Engine(bin, indexFile))
        state.counts = counts
        state.built = true
        state.builtAt = Date.now()
        state.error = null
      } catch (error) {
        state.error = String(error)
      } finally {
        state.building = null
      }
    })()
    return state.building
  }

  const search = async (query, kind, limit) => {
    const targets = kind === "all" || !engines.has(kind) ? Array.from(engines.keys()) : [kind]
    const started = Date.now()
    const batches = await Promise.all(targets.map(async (k) => {
      const engine = engines.get(k)
      try {
        const result = await engine.query({ q: query, kind: k }, limit)
        // Newer engines answer {total, items}; older ones answer a bare array.
        if (Array.isArray(result)) return { rows: result, total: result.length, perKind: {} }
        if (result && Array.isArray(result.items)) {
          return {
            rows: result.items,
            total: Number(result.total) || result.items.length,
            perKind: result.perKind && typeof result.perKind === "object" ? result.perKind : {},
          }
        }
        return { rows: [], total: 0, perKind: {} }
      } catch { return { rows: [], total: 0, perKind: {} } }
    }))
    let total = 0
    // Per-source hit counts for this query: each engine only knows its own kind.
    const perKind = {}
    const items = []
    for (let i = 0; i < batches.length; i++) {
      total += batches[i].total
      for (const k of Object.keys(batches[i].perKind)) {
        perKind[k] = (perKind[k] || 0) + batches[i].perKind[k]
      }
      for (const item of batches[i].rows) {
        items.push({
          Sid: item.Sid,
          Title: item.Title,
          Kind: item.Kind || targets[i],
          Score: item.Score,
          Snippet: item.Snippet,
        })
      }
    }
    items.sort((x, y) => (y.Score || 0) - (x.Score || 0))
    return { items: items.slice(0, limit), total: total, perKind: perKind, ms: Date.now() - started }
  }

  // One entry point for the HTTP route and the agent tool: exact bitmap
  // search first; when it finds nothing and a fuzzy mode was requested, scan
  // the corpus with that mode instead.
  const searchAny = async (query, kind, limit, options) => {
    const found = await search(query, kind, limit)
    const mode = options && typeof options.fuzzy === "string" ? options.fuzzy : "off"
    if (found.total > 0 || (mode !== "typo" && mode !== "subsequence")) return found
    const caseSensitive = Boolean(options && options.matchCase)
    return fuzzySearch(query, kind, limit, mode, caseSensitive)
  }

  // Fuzzy fallback: the bitmap index only answers literal substrings, so a
  // typo-tolerant or subsequence query scans the exported corpus instead.
  // It only runs when the exact pass found nothing, so normal searches keep
  // the millisecond path.
  const fuzzySearch = async (query, kind, limit, mode, caseSensitive) => {
    const started = Date.now()
    const targets = kind === "all" || !engines.has(kind) ? SOURCE_KINDS.slice() : [kind]
    const items = []
    let scanned = 0
    const cap = Math.max(200, limit * 4)
    for (const target of targets) {
      const file = join(corpusDir, "corpus-" + target + ".jsonl")
      // Streamed line by line: the session corpus is ~70 MB and is never
      // worth holding in memory at once.
      const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
      for await (const line of lines) {
        if (line.length === 0) continue
        let doc
        try { doc = JSON.parse(line) } catch { continue }
        scanned++
        const body = String(doc.body || "")
        if (body.length === 0) continue
        const hit = fuzzyMatch(mode, query, body, caseSensitive)
        if (hit === null) continue
        items.push({
          Sid: doc.sid,
          Title: doc.title || "",
          Kind: doc.kind || target,
          Score: 1,
          Snippet: makeSnippet(body, hit.ranges, 90),
          Fuzzy: true,
        })
        if (items.length >= cap) break
      }
      if (items.length >= cap) break
    }
    const perKind = {}
    for (const item of items) perKind[item.Kind] = (perKind[item.Kind] || 0) + 1
    return { items: items.slice(0, limit), total: items.length, perKind: perKind, fuzzy: true, scanned: scanned, ms: Date.now() - started }
  }

  // Model-facing search: the same engine and the same sources the panel uses,
  // so an agent can look things up in past conversations without the UI.
  // Registered through inject() so a profile without the tool registry simply
  // does not get the tool instead of failing to load.
  if (typeof ctx.inject === "function") {
    ctx.inject(["tools"], (sctx) => sctx.effect(() => sctx.tools.register({
      name: "search_session_text",
      description: "Search the text of past DSH conversations, plus stored memories, project documents and runtime memory, for a literal substring. Returns the strongest matching rows with a highlighted snippet, their source, and a session id that can be opened in the UI. Use it to recall earlier work across sessions.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Literal text to look for. Two or more characters work best; the index matches substrings, not words." },
          kind: { type: "string", enum: SOURCE_KINDS, description: "Restrict to one source: session (workspace conversations), memory (stored insights), document (project documents) or runtime (MEMORY.md / USER.md). Omit to search all of them." },
          limit: { type: "number", description: "Maximum rows to return, 1-50. Defaults to 10." },
          fuzzy: { type: "string", enum: ["off", "typo", "subsequence"], description: "Fallback used only when nothing matches literally: typo tolerates small spelling errors, subsequence matches the letters in order inside one word." },
          matchCase: { type: "boolean", description: "Match case exactly. Defaults to false." },
        },
        required: ["query"],
      },
      output: {
        schema: { type: "string" },
        render: (_args, value) => [{ type: "text", text: value }],
      },
      async execute(args) {
        const options = args && typeof args === "object" ? args : {}
        const query = typeof options.query === "string" ? options.query.trim() : ""
        if (query === "") return "search_session_text: query must be non-empty text."
        if (!state.built) {
          void build()
          return "search_session_text: the index is still being built. Try again in a few seconds."
        }
        const kind = SOURCE_KINDS.indexOf(options.kind) >= 0 ? options.kind : "all"
        const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(50, options.limit)) : 10
        const found = await searchAny(query, kind, limit, { fuzzy: options.fuzzy, matchCase: options.matchCase === true })
        if (found.items.length === 0) return "search_session_text: no matches for " + JSON.stringify(query) + "."
        const lines = [
          "search_session_text: " + String(found.total) + " match(es) for " + JSON.stringify(query) +
            " (" + String(found.ms) + " ms" + (found.fuzzy === true ? ", fuzzy fallback" : "") + ")",
        ]
        for (const item of found.items) {
          const workspace = state.workspaceOf.get(String(item.Sid))
          lines.push("")
          lines.push("- [" + String(item.Kind) + "] " + String(item.Title || "(untitled)") + (workspace ? " · " + workspace : ""))
          lines.push("  id: " + String(item.Sid))
          lines.push("  " + String(item.Snippet || "").replace(/[\r\n]+/g, " "))
        }
        return lines.join(NL)
      },
    })), "session-find: search_session_text")
  }

  const timer = setTimeout(() => { void build() }, 2000)
  ctx.effect(() => () => {
    clearTimeout(timer)
    for (const engine of engines.values()) engine.stop()
    engines.clear()
  }, "dsh-session-find: lifetime")

  ctx.inject(["webServer"], (webCtx) => {
    const handler = async (request, response, peer) => {
    if (!isOwner(peer)) {
      writeJson(response, 403, { ok: false, error: "owner access required" })
      return
    }
      try {
        const url = new URL(request.url || "/", "http://localhost")
        if (url.pathname === STATUS_ROUTE) {
          writeJson(response, 200, {
            ok: true,
            built: state.built,
            building: state.building !== null,
            docs: totalDocs(),
            counts: state.counts,
            builtAt: state.builtAt,
            version: 4,
            error: state.error,
          })
          return
        }
        const raw = await readBody(request)
        let parsed = {}
        try { parsed = JSON.parse(raw.toString("utf8") || "{}") } catch { parsed = {} }
        if (url.pathname === PROBE_ROUTE) {
          const sid = typeof parsed.sid === "string" ? parsed.sid : ""
          const hostIds = Array.isArray(parsed.hostIds) ? parsed.hostIds.map(String) : []
          const root = join(dshHome(), "sessions")
          const folders = []
          const walkProbe = async (base) => {
            let entries = []
            try { entries = await readdir(base, { withFileTypes: true }) } catch { return }
            for (const entry of entries) {
              if (!entry.isDirectory()) continue
              const full = join(base, entry.name)
              if (entry.name.includes(sid)) {
                const files = []
                try {
                  for (const f of await readdir(full, { withFileTypes: true })) {
                    if (!f.isFile()) continue
                    let size = 0
                    try { size = (await stat(join(full, f.name))).size } catch {}
                    files.push({ name: f.name, size: size })
                  }
                } catch {}
                const rel = full.slice(root.length).split(/[\\/]/).filter(Boolean)
                folders.push({ workspace: rel[0] || "", folder: entry.name, files: files })
              } else {
                await walkProbe(full)
              }
            }
          }
          await walkProbe(root)
          writeJson(response, 200, {
            ok: true,
            sid: sid,
            host: { count: hostIds.length, has: hostIds.indexOf(sid) >= 0, sample: hostIds.slice(0, 5) },
            disk: folders,
            index: { docs: totalDocs(), indexed: state.workspaceOf.has(sid), workspace: state.workspaceOf.get(sid) || null },
          })
          return
        }
        if (url.pathname === OPEN_ROUTE) {
          const sid = typeof parsed.sid === "string" ? parsed.sid : ""
          const target = resolveOpenPath(sid)
          if (target === null) { writeJson(response, 404, { ok: false, error: "no file for " + sid }); return }
          openInShell(target)
          writeJson(response, 200, { ok: true, path: target })
          return
        }
        const query = typeof parsed.query === "string" ? parsed.query.trim() : ""
        const kind = SOURCE_KINDS.indexOf(parsed.kind) >= 0 ? parsed.kind : "all"
        const limit = Number.isFinite(parsed.limit) ? Math.max(1, Math.min(100, parsed.limit)) : 20
        if (query === "") { writeJson(response, 400, { ok: false, error: "empty query" }); return }
        if (!state.built) {
          void build()
          writeJson(response, 200, { ok: true, items: [], warmup: true, docs: totalDocs(), counts: state.counts })
          return
        }
        const fuzzy = typeof parsed.fuzzy === "string" ? parsed.fuzzy : "off"
        const found = await searchAny(query, kind, limit, { fuzzy: fuzzy, matchCase: parsed.matchCase === true })
        for (const item of found.items) {
          const ws = state.workspaceOf.get(String(item.Sid))
          if (ws !== undefined) item.Workspace = ws
        }
        writeJson(response, 200, {
          ok: true,
          items: found.items,
          workspaceCounts: state.workspaceCounts,
          total: found.total,
          perKind: found.perKind,
          ms: found.ms,
          docs: totalDocs(),
          counts: state.counts,
          kind: kind,
          fuzzy: found.fuzzy === true,
        })
      } catch (error) {
        writeJson(response, 500, { ok: false, error: String(error) })
      }
    }
    // Security: every route requires DSH owner authentication. The host guard
    // (auth: "required") already refuses anonymous callers with 401 and
    // cross-site/rebinding requests with 403; the handler then requires an
    // owner principal so a non-owner peer cannot read conversation text or
    // trigger a local file open.
    webCtx.webServer.register({ kind: "exact", path: ROUTE, auth: "required", handler: handler })
    webCtx.webServer.register({ kind: "exact", path: PROBE_ROUTE, auth: "required", handler: handler })
    webCtx.webServer.register({ kind: "exact", path: STATUS_ROUTE, auth: "required", handler: handler })
    webCtx.webServer.register({ kind: "exact", path: OPEN_ROUTE, auth: "required", handler: handler })
    webCtx.webServer.register({
      kind: "exact",
      path: PAGE_ROUTE,
      auth: "required",
      handler: async (request, response, peer) => {
        if (!isOwner(peer)) {
          writeJson(response, 403, { ok: false, error: "owner access required" })
          return
        }
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
        response.end(PAGE_HTML)
      },
    })
  })
}

export { ROUTE, STATUS_ROUTE, SOURCE_KINDS, exportCorpus, extractSession }