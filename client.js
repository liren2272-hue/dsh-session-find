// Client half of @local/dsh-session-find.
//
// Ctrl+F opens a command-palette style overlay; typing queries the Host half
// (Go bitmap inverted index over every past conversation body) and Enter jumps
// to the hit. The shortcut is an ordinary command in 通用设置 → 通用快捷键, so
// the user can rebind it like any core command.
window.__ModuleLoader__.load({
  id: "@local/dsh-session-find",
  factory(require) {
    const React = require("react")
    const ReactDOM = require("react-dom")
    const h = React.createElement

    const NS = "session-find"
    const COMMAND_ID = "session-find.open"
    const ATTR = "data-dsh-session-find"
    const SEARCH_ROUTE = "/dsh-session-find/search"
    const OPEN_ROUTE = "/dsh-session-find/open"
    const PROBE_ROUTE = "/dsh-session-find/probe"

    const zh = {
      "command.label": "跨会话全文搜索",
      "dialog.aria": "跨会话全文搜索",
      "input.placeholder": "搜索历史对话、记忆与文档…",
      "hint.empty": "输入关键词，按来源逐字检索",
      "hint.warmup": "索引构建中，稍候…",
      "hint.none": "没有匹配的内容",
      "hint.count": "共 {n} 条结果",
      "hint.fuzzy": "精确无结果 · 已按近似匹配",
      "action.fuzzy": "模糊匹配",
      "action.fuzzy.typo": "模糊匹配：错字容忍（再次点击切换子序列）",
      "action.fuzzy.subsequence": "模糊匹配：子序列（再次点击关闭）",
    "hint.archived": "该会话已归档，不能直接打开",
    "row.archived": "已归档",
    "row.archived.hint": "该会话已归档，取消归档后可在工作区中打开",
        "hint.missing": "该会话不在当前会话列表中，无法打开",
        "row.missing": "不在列表",
        "row.missing.hint": "磁盘上仍有记录，但当前工作区未登记该会话",
        "hint.foreign": "该会话属于另一个工作区，请先切换到那个工作区再打开",
        "row.foreign": "其它工作区",
        "row.foreign.hint": "该会话属于另一个工作区；在左侧工作区列表切换过去后即可打开",
      "hint.count.capped": "共 {n} 条，显示前 {m} 条",
      "hint.error": "搜索服务不可用",
      "hint.loading": "检索中…",
      "footer.updown": "↑↓ 选择",
      "footer.enter": "Enter 打开",
      "footer.esc": "Esc 关闭",
      "tab.all": "全部",
      "tab.session": "工作区对话",
        "tab.memory": "记忆",
      "tab.document": "项目文档",
      "tab.runtime": "运行时记忆",
      "action.minimize": "最小化",
      "action.collapse": "收起结果",
      "action.expand": "展开结果",
      "action.close": "关闭",
      "trigger.label": "搜索",
      "trigger.title": "跨会话全文搜索（Ctrl+F）",
      "mini.label": "打开全文搜索",
      "index.summary": "{n} 篇内容已索引",
      "index.none": "复制到剪贴板",
      "note.memory": "记忆条目没有独立会话，双击复制内容",
    }
    const en = {
      "command.label": "Search all conversations",
      "dialog.aria": "Search all conversations",
      "input.placeholder": "Search conversations, memories and documents…",
      "hint.empty": "Type a keyword to search every source literally",
      "hint.warmup": "Building the index, one moment…",
      "hint.none": "Nothing matched",
      "hint.count": "{n} results",
      "hint.fuzzy": "no exact match · showing fuzzy",
      "action.fuzzy": "Fuzzy match",
      "action.fuzzy.typo": "Fuzzy: typo tolerant (click for subsequence)",
      "action.fuzzy.subsequence": "Fuzzy: subsequence (click to turn off)",
    "hint.archived": "That session is archived and cannot be opened",
    "row.archived": "Archived",
    "row.archived.hint": "Archived session — unarchive it in the workspace to open",
        "hint.missing": "That session is not in the current session list and cannot be opened",
        "row.missing": "Not listed",
        "row.missing.hint": "Still on disk, but the current workspace does not register this session",
        "hint.foreign": "That session belongs to another workspace; switch to it first",
        "row.foreign": "Other workspace",
        "row.foreign.hint": "Belongs to another workspace — switch to it in the workspace list to open",
      "hint.count.capped": "{n} results, showing {m}",
      "hint.error": "Search service unavailable",
      "hint.loading": "Searching…",
      "footer.updown": "↑↓ select",
      "footer.enter": "Enter open",
      "footer.esc": "Esc close",
      "tab.all": "All",
      "tab.session": "Conversations",
        "tab.memory": "Memories",
      "tab.document": "Documents",
      "tab.runtime": "Runtime memory",
      "action.minimize": "Minimize",
      "action.collapse": "Collapse results",
      "action.expand": "Expand results",
      "action.close": "Close",
      "trigger.label": "Search",
      "trigger.title": "Search all conversations (Ctrl+F)",
      "mini.label": "Open full-text search",
      "index.summary": "{n} items indexed",
      "index.none": "Copy to clipboard",
      "note.memory": "A memory entry has no session; double-click copies its text",
    }

    const CSS = [
      /* VS Code style find widget: a compact strip seated directly below the
         session tab strip, measured at runtime into --sf-top. No backdrop, so the
         page underneath stays usable. */
      "[data-dsh-session-find]{position:fixed;top:var(--sf-top,64px);left:var(--sf-left,auto);right:var(--sf-right,16px);width:var(--sf-width,auto);z-index:1900;display:flex;justify-content:flex-end;pointer-events:none}",
      "[data-dsh-session-find] .sf-widget{pointer-events:auto;width:min(420px,calc(100vw - 32px));display:flex;flex-direction:column;border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-elevated,var(--dsw-alias-bg-base,#fff));color:var(--dsw-alias-label-primary,#111);box-shadow:0 4px 16px rgba(0,0,0,.22);border:1px solid var(--dsw-alias-border-default,rgba(0,0,0,.14))}",
      "[data-dsh-session-find] .sf-find-row{display:flex;align-items:center;gap:6px;padding:4px 6px}",
      "[data-dsh-session-find] .sf-input{flex:1;min-width:0;border:1px solid var(--dsw-alias-border-default,rgba(0,0,0,.18));border-radius:3px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font-size:12px;line-height:18px;padding:3px 6px;outline:0}",
      "[data-dsh-session-find] .sf-input:focus{border-color:var(--dsw-alias-border-focus,#0a84ff)}",
      "[data-dsh-session-find] .sf-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);white-space:nowrap}",
      "[data-dsh-session-find] .sf-icon{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer;font:inherit;font-size:13px;line-height:16px;padding:2px 5px;border-radius:3px}",
      "[data-dsh-session-find] .sf-icon:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.08));color:var(--dsw-alias-label-primary,#111)}",
      "[data-dsh-session-find] .sf-tabs{display:flex;gap:2px;padding:0 6px 4px;overflow-x:auto}",
      "[data-dsh-session-find] .sf-icon[data-on=\"true\"]{color:var(--dsw-alias-brand-primary,#4d6bfe);font-weight:600}",
      "[data-dsh-session-find] .sf-meta[data-warn=\"true\"]{color:var(--dsw-alias-state-warn,#c98a00)}",
      "[data-dsh-session-find] .sf-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:11px;line-height:16px;padding:2px 7px;border-radius:3px;cursor:pointer;white-space:nowrap}",
      "[data-dsh-session-find] .sf-tab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.08))}",
      "[data-dsh-session-find] .sf-tab[data-on=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.1));color:var(--dsw-alias-label-primary,#111);font-weight:600}",
      "[data-dsh-session-find] .sf-tab-n{opacity:.6;margin-left:4px;font-weight:400}",
      "[data-dsh-session-find] .sf-list{max-height:min(44vh,calc(100vh - var(--sf-top,64px) - 160px));overflow-y:auto;padding:2px 4px 4px;border-top:1px solid var(--dsw-alias-border-default,rgba(0,0,0,.08))}",
      "[data-dsh-session-find] .sf-row{display:block;width:100%;text-align:left;border:0;background:transparent;color:inherit;border-radius:3px;padding:4px 6px;cursor:pointer;font:inherit}",
      "[data-dsh-session-find] .sf-row[data-active=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.08))}",
      "[data-dsh-session-find] .sf-title{font-size:12px;font-weight:600;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      "[data-dsh-session-find] .sf-snippet{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#6b7280);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
      "[data-dsh-session-find] .sf-snippet b{color:var(--dsw-alias-label-primary,#111);background:rgba(255,196,0,.4);border-radius:2px}",
      "[data-dsh-session-find] .sf-hint{padding:8px 6px;font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280)}",
      "[data-dsh-session-find] .sf-badge{font-size:10px;padding:0 5px;border-radius:3px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.08));color:var(--dsw-alias-label-secondary,#6b7280);margin-right:5px}",
      "[data-dsh-session-find] .sf-badge-archived{background:var(--dsw-alias-bg-tertiary,rgba(0,0,0,.12));color:var(--dsw-alias-label-tertiary,#8b909a)}",
      "[data-dsh-session-find] .sf-badge-missing{background:var(--dsw-alias-bg-tertiary,rgba(0,0,0,.12));color:var(--dsw-alias-label-tertiary,#8b909a);border:1px dashed currentColor;opacity:.85}",
      "[data-dsh-session-find] .sf-badge-foreign{background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.08));color:var(--dsw-alias-label-secondary,#6b7280)}",
      "[data-dsh-session-find] .sf-row[data-archived=\"true\"] .sf-title{opacity:.62}",
    ].join("")

    function installStyle() {
      if (typeof document === "undefined") return function () {}
      const selector = "style[data-plugin-css=session-find]"
      if (document.querySelector(selector) !== null) return function () {}
      const tag = document.createElement("style")
      tag.dataset.plugin = "@local/dsh-session-find"
      tag.dataset.pluginCss = "session-find"
      tag.textContent = CSS
      document.head.appendChild(tag)
      return function () { if (tag.parentNode !== null) tag.parentNode.removeChild(tag) }
    }

    /** Snippet with the matched keyword wrapped in <b>. */
    function snippetNodes(snippet, query) {
      const text = String(snippet || "").replace(/>>>|<<</g, "")
      const key = String(query || "").trim()
      if (key === "") return [text]
      const at = text.toLowerCase().indexOf(key.toLowerCase())
      if (at < 0) return [text]
      return [
        text.slice(0, at),
        h("b", { key: "m" }, text.slice(at, at + key.length)),
        text.slice(at + key.length),
      ]
    }

    const SOURCES = ["session", "memory", "document", "runtime"]

    /** Memory/document/runtime hits have no session to open: copy their text instead. */
    // The Host keeps the archive set in its workspace registry; an archived Session
  // still exists on disk (so it is still searchable) but the workspace refuses to
  // open it, which is what makes a click appear to land on a blank "new chat".
  var archivedIds = []
  var archivedListeners = new Set()
  function setArchived(list) {
    var next = Array.isArray(list) ? list.map(String) : []
    if (next.length === archivedIds.length && next.every(function (id, i) { return id === archivedIds[i] })) return
    archivedIds = next
    archivedListeners.forEach(function (fn) { fn() })
  }
  function useArchived() {
    return React.useSyncExternalStore(
      function (fn) { archivedListeners.add(fn); return function () { archivedListeners.delete(fn) } },
      function () { return archivedIds },
      function () { return archivedIds },
    )
  }
  function isArchived(list, sid) { return list.indexOf(String(sid)) >= 0 }

  // The Host session list is the only authority on what can actually be opened:
  // session.v4.jsonl.zstd files on disk are far more numerous than the sessions
  // the Host still registers, and retain() throws "unknown session" for the rest.
  var knownIds = []
  var knownSet = null
  var knownListeners = new Set()
  function setKnown(list) {
    var next = Array.isArray(list) ? list.map(String) : []
    if (next.length === knownIds.length && next.every(function (id, i) { return id === knownIds[i] })) return
    knownIds = next
    knownSet = null
    knownListeners.forEach(function (fn) { fn() })
  }
  function useKnown() {
    return React.useSyncExternalStore(
      function (fn) { knownListeners.add(fn); return function () { knownListeners.delete(fn) } },
      function () { return knownIds },
      function () { return knownIds },
    )
  }
  /** Post the Host session-list snapshot so the Host half can answer "does it know this id". */
  function probeHost(sid, ids) {
    return fetch(PROBE_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sid: String(sid), hostIds: Array.isArray(ids) ? ids.map(String) : [] }),
    }).then(function (r) { return r.json() })
  }
  globalThis.__sessionFindProbe = probeHost

  var workspaceCounts = {}
  function setWorkspaceCounts(next) { workspaceCounts = (next && typeof next === "object") ? next : {} }
  /** True when the hit lives in a workspace folder other than the one the Host has open. */
  function isForeignWorkspace(row) {
    const ws = row && row.Workspace
    if (typeof ws !== "string" || ws === "") return false
    const open = Object.keys(workspaceCounts)[0]
    return typeof open === "string" && open !== "" ? ws !== open : false
  }
  function isOpenable(sid) {
    if (knownSet === null) { knownSet = new Set(knownIds); knownIds.forEach(function (id) { knownSet.add(id) }) }
    return knownSet.size === 0 ? true : knownSet.has(String(sid))
  }

  function isSessionKind(kind) {
      return kind === "session" || kind === undefined || kind === null
    }

    function copyText(text) {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          void navigator.clipboard.writeText(String(text || ""))
          return true
        }
      } catch (error) { console.warn("[session-find] clipboard", error) }
      return false
    }

    // After jumping into a Session the conversation may still be loading, so the
    // match is looked for on a short timer instead of once. The Host exposes no
    // scroll-to-message API, so the first rendered node containing the query is
    // scrolled into view and flashed with a temporary outline; nothing in the
    // React tree is mutated and the marks are removed once the flash ends.
    function highlightInConversation(query) {
      const needle = String(query || "").trim()
      if (needle === "" || typeof document === "undefined") return function () {}
      const lower = needle.toLowerCase()
      let done = false
      let timer = 0
      const marks = []
      const cleanup = function () {
        done = true
        window.clearInterval(timer)
        window.clearTimeout(timer)
        for (const node of marks) {
          node.style.outline = node.getAttribute("data-sf-prev-outline") || ""
          node.style.outlineOffset = node.getAttribute("data-sf-prev-offset") || ""
          node.removeAttribute("data-sf-prev-outline")
          node.removeAttribute("data-sf-prev-offset")
          node.removeAttribute("data-sf-hit")
        }
      }
      const attempt = function () {
        if (done) return
        const scroller = document.querySelector("[data-chat-anchor-key]")
        if (scroller === null) return
        const rows = document.querySelectorAll("[data-chat-anchor-key]")
        for (const row of rows) {
          if (!(row instanceof HTMLElement)) continue
          const text = (row.textContent || "").toLowerCase()
          if (text.indexOf(lower) < 0) continue
          row.setAttribute("data-sf-hit", "")
          row.setAttribute("data-sf-prev-outline", row.style.outline || "")
          row.setAttribute("data-sf-prev-offset", row.style.outlineOffset || "")
          row.style.outline = "2px solid var(--dsw-alias-brand-primary, #4d6bfe)"
          row.style.outlineOffset = "4px"
          marks.push(row)
          try { row.scrollIntoView({ block: "center", behavior: "smooth" }) } catch {}
          window.clearInterval(timer)
          window.setTimeout(cleanup, 2600)
          return
        }
      }
      attempt()
      timer = window.setInterval(attempt, 250)
      window.setTimeout(function () { if (!done) { window.clearInterval(timer) } }, 6000)
      return cleanup
    }

    // Memories, documents and runtime notes have no in-app viewer, so hand the
    // backing file to the OS default handler. The host resolves the path and
    // shells out; a failure surfaces as a hint instead of a silent no-op.
    function openFile(sid) {
      if (typeof sid !== "string" || sid === "") return Promise.resolve(false)
      return fetch(OPEN_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sid: sid }),
      })
        .then(function (res) { return res.json() })
        .then(function (data) { return Boolean(data && data.ok) })
        .catch(function (error) { console.warn("[session-find] open file failed", error); return false })
    }

    /**
     * The find widget, modelled on VS Code's editor find: a compact strip pinned
     * to the top-right. It has no backdrop and never traps focus, so the page
     * underneath stays scrollable and clickable while it is open. The result list
     * only appears once a query returns hits, and Escape collapses the widget.
     */
    function FindWidget(props) {
      const { t, onClose, openSession, store } = props
      const [query, setQuery] = React.useState("")
      const [source, setSource] = React.useState("session")
      const [fuzzy, setFuzzy] = React.useState("off")
      const [items, setItems] = React.useState([])
      const [active, setActive] = React.useState(0)
      const [status, setStatus] = React.useState("empty")
      const [docs, setDocs] = React.useState(0)
      const [total, setTotal] = React.useState(0)
      const [hits, setHits] = React.useState({})
      const archivedList = useArchived()
      const [counts, setCounts] = React.useState({})
      const [elapsed, setElapsed] = React.useState(0)
      const [fallback, setFallback] = React.useState(false)
      const [expanded, setExpanded] = React.useState(false)
      const inputRef = React.useRef(null)
      const seq = React.useRef(0)
      const rootRef = React.useRef(null)

      React.useEffect(function () {
        if (inputRef.current !== null) inputRef.current.focus()
      }, [])

      // Pin the widget to the main conversation pane, not to the window: it must
      // sit under the session tab strip and follow that pane when the sidebar
      // collapses, a side panel opens, or the window is resized. The strip and
      // the pane are measured live; anything they cannot report falls back to
      // the old window-anchored geometry.
      React.useEffect(function () {
        function measure() {
          const node = rootRef.current
          if (node === null) return
          const strip = document.querySelector("[data-conversation-tabs]")
          let top = 64
          if (strip !== null) {
            const rect = strip.getBoundingClientRect()
            if (rect.height > 0) top = Math.round(rect.bottom) + 8
          }
          node.style.setProperty("--sf-top", top + "px")

          // The pane is the strip's nearest sized ancestor; its box tells us
          // where the conversation column actually is.
          const pane = strip !== null ? strip.closest("[data-conversation-pane]") || strip.parentElement : null
          if (pane !== null) {
            const box = pane.getBoundingClientRect()
            if (box.width > 240) {
              const inset = 12
              const width = Math.min(420, box.width - inset * 2)
              node.style.setProperty("--sf-left", Math.round(box.left + box.width - inset - width) + "px")
              node.style.setProperty("--sf-right", "auto")
              node.style.setProperty("--sf-width", Math.round(width) + "px")
              return
            }
          }
          node.style.setProperty("--sf-left", "auto")
          node.style.setProperty("--sf-right", "16px")
          node.style.setProperty("--sf-width", "auto")
        }
        measure()
        window.addEventListener("resize", measure)
        const timer = window.setInterval(measure, 400)
        return function () {
          window.removeEventListener("resize", measure)
          window.clearInterval(timer)
        }
      }, [])

      // Non-modal widget: a click anywhere outside dismisses it, like the
      // browser's own find bar. pointerdown (not click) so it closes on the
      // press, before the page underneath reacts to the same gesture.
      React.useEffect(function () {
        function onPointerDown(event) {
          const node = rootRef.current
          if (node === null) return
          const target = event.target
          if (target !== null && node.contains(target)) return
          onClose()
        }
        document.addEventListener("pointerdown", onPointerDown, true)
        return function () {
          document.removeEventListener("pointerdown", onPointerDown, true)
        }
      }, [onClose])

      // Per-source totals change while the background index is still building,
      // so poll them: reading once leaves the tab numbers stale until reopen.
      React.useEffect(function () {
        let alive = true
        function pull() {
          fetch("/dsh-session-find/status", { credentials: "same-origin" })
            .then(function (response) { return response.json() })
            .then(function (data) {
              if (!alive || !data || data.ok !== true) return
              setCounts(data.counts && typeof data.counts === "object" ? data.counts : {})
              setDocs(Number(data.docs || 0))
            })
            .catch(function () {})
        }
        pull()
        const timer = window.setInterval(pull, 3000)
        return function () { alive = false; window.clearInterval(timer) }
      }, [])

      React.useEffect(function () {
        const q = query.trim()
        if (q === "") { setItems([]); setTotal(0); setHits({}); setFallback(false); setStatus("empty"); return undefined }
        const mine = ++seq.current
        setStatus("loading")
        const timer = setTimeout(function () {
          fetch("/dsh-session-find/search", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query: q, kind: source, limit: 40, fuzzy: fuzzy }),
          })
            .then(function (response) { return response.json() })
            .then(function (data) {
              if (mine !== seq.current) return
              if (!data || data.ok !== true) { setStatus("error"); return }
              if (data.warmup === true) { setStatus("warmup"); setItems([]); setTotal(0); setHits({}); return }
              const list = Array.isArray(data.items) ? data.items : []
              setItems(list)
              setTotal(Number(data.total) || list.length)
              setHits(data.perKind && typeof data.perKind === "object" ? data.perKind : {})
              setActive(0)
              setDocs(Number(data.docs || 0))
              if (data.counts && typeof data.counts === "object") setCounts(data.counts)
              setElapsed(Number(data.ms || 0))
              setFallback(data.fuzzy === true)
              setStatus(list.length === 0 ? "none" : "ok")
            })
            .catch(function () { if (mine === seq.current) setStatus("error") })
        }, 120)
        return function () { clearTimeout(timer) }
      }, [query, source, fuzzy])

      // Sessions jump to the conversation. Everything else has no in-app viewer,
      // so it hands the real file to the OS default handler via the host.
      const open = React.useCallback(function (row) {
        if (!row) return
        if (isSessionKind(row.Kind)) {
          // Archived Sessions are refused by the workspace registry, so opening one
          // just lands on a blank conversation; say why instead of jumping.
          if (isArchived(archivedIds, row.Sid)) { setStatus("archived"); return }
          if (isForeignWorkspace(row)) { setStatus("foreign"); return }
          // No pre-flight membership check: the Host is the only authority on what it
          // can retain, and asking it up front needs a round trip we cannot complete.
          // Jump first; if the Host refuses, report its own reason in the status line.
          try {
            openSession(row.Sid)
          } catch (error) {
            console.warn("[session-find] open failed", error)
            setStatus("missing")
            return
          }
          onClose()
          highlightInConversation(query)
          return
        }
        openFile(row.Sid)
      }, [onClose, openSession, query, setStatus])

      const onKeyDown = function (event) {
        if (event.key === "Escape") { event.preventDefault(); onClose(); return }
        if (event.key === "ArrowDown") {
          event.preventDefault()
          setExpanded(true)
          setActive(function (i) { return Math.min(i + 1, Math.max(items.length - 1, 0)) })
          return
        }
        if (event.key === "ArrowUp") {
          event.preventDefault()
          setActive(function (i) { return Math.max(i - 1, 0) })
          return
        }
        if (event.key === "Enter") { event.preventDefault(); open(items[active]) }
      }

      const hint = status === "empty" ? t("hint.empty")
        : status === "warmup" ? t("hint.warmup")
        : status === "none" ? t("hint.none")
        : status === "archived" ? t("hint.archived")
        : status === "missing" ? t("hint.missing")
        : status === "foreign" ? t("hint.foreign")
        : status === "error" ? t("hint.error")
        : status === "loading" ? t("hint.loading")
        : ""

      // Tab numbers mean "how many of this query live in that source", which is
      // what changes as you type; with an empty query they fall back to the
      // corpus size of that source so the strip is never blank.
      const tabs = SOURCES.map(function (kind) {
        const n = query.trim() === "" ? counts[kind] : hits[kind]
        return h("button", {
          key: kind,
          type: "button",
          className: "sf-tab",
          "data-on": source === kind ? "true" : "false",
          onClick: function () { setSource(kind) },
        }, t("tab." + kind), typeof n === "number" && n > 0 ? h("span", { className: "sf-tab-n" }, String(n)) : null)
      })

      // VS Code behaviour: the result list folds away with Shift+Escape-less
      // toggling; a bare Escape closes the whole widget.
      const showList = expanded && status !== "empty"

      return h("div", { [ATTR]: "", role: "search", ref: rootRef },
        h("div", { className: "sf-widget" },
          h("div", { className: "sf-find-row" },
            h("input", {
              ref: inputRef,
              className: "sf-input",
              type: "text",
              value: query,
              placeholder: t("input.placeholder"),
              "aria-label": t("dialog.aria"),
              onChange: function (e) { setQuery(e.target.value); setExpanded(true) },
              onFocus: function () { setExpanded(true) },
              onKeyDown: onKeyDown,
            }),
            fallback && status === "ok"
              ? h("span", { className: "sf-meta", "data-warn": "true" }, t("hint.fuzzy"))
              : null,
            status === "ok"
              ? h("span", { className: "sf-meta" }, total > items.length
                  ? t("hint.count.capped", { n: total, m: items.length })
                  : t("hint.count", { n: total }))
              : null,
            h("button", {
              type: "button",
              className: "sf-icon",
              "data-on": fuzzy !== "off" ? "true" : "false",
              title: fuzzy === "off" ? t("action.fuzzy") : fuzzy === "typo" ? t("action.fuzzy.typo") : t("action.fuzzy.subsequence"),
              "aria-label": t("action.fuzzy"),
              "aria-pressed": fuzzy !== "off" ? "true" : "false",
              onClick: function () { setFuzzy(fuzzy === "off" ? "typo" : fuzzy === "typo" ? "subsequence" : "off") },
            }, fuzzy === "off" ? "Ab" : fuzzy === "typo" ? "ab" : "→"),
            h("button", {
              type: "button",
              className: "sf-icon",
              title: showList ? t("action.collapse") : t("action.expand"),
              "aria-label": showList ? t("action.collapse") : t("action.expand"),
              onClick: function () { setExpanded(!showList) },
            }, showList ? "⌃" : "⌄"),
            h("button", { type: "button", className: "sf-icon", title: t("action.close"), "aria-label": t("action.close"), onClick: onClose }, "×"),
          ),
          h("div", { className: "sf-tabs", role: "tablist" }, tabs),
          showList
            ? h("div", { className: "sf-list", role: "listbox" },
                status === "ok"
                  ? items.map(function (row, index) {
                      const sessionRow = isSessionKind(row.Kind)
                      const rowArchived = sessionRow && isArchived(archivedList, row.Sid)
                      const badge = sessionRow
                        ? (rowArchived
                            ? h("span", { className: "sf-badge sf-badge-archived" }, t("row.archived"))
                            : (isForeignWorkspace(row)
                              ? h("span", { className: "sf-badge sf-badge-foreign" }, t("row.foreign"))
                              : null))
                        : h("span", { className: "sf-badge" }, t("tab." + String(row.Kind || "memory")))
                      return h("button", {
                        key: String(row.Sid || index),
                        type: "button",
                        role: "option",
                        className: "sf-row",
                        "data-archived": rowArchived ? "true" : "false",
                        title: rowArchived ? t("row.archived.hint")
                          : (sessionRow && isForeignWorkspace(row) ? t("row.foreign.hint") : undefined),
                        "data-active": index === active ? "true" : "false",
                        "aria-selected": index === active,
                        onMouseEnter: function () { setActive(index) },
                        onClick: function () { open(row) },
                        onDoubleClick: function () {
                          if (!isSessionKind(row.Kind)) open(row)
                        },
                      },
                        h("div", { className: "sf-title" }, badge, String(row.Title || "").trim() === "" ? String(row.Sid || "") : row.Title),
                        h("div", { className: "sf-snippet" }, snippetNodes(row.Snippet, query)),
                      )
                    })
                  : h("div", { className: "sf-hint" }, hint),
              )
            : null,
        ),
      )
    }

    /**
     * Hosts the find widget. State lives in the store owned by apply() so the
     * shortcut can open the widget even before this component has mounted.
     * States: closed | open. The widget is non-modal: no backdrop, no focus
     * trap, so the page underneath keeps working.
     */
    function OverlayHost(props) {
      const { t, openSession, store } = props
      const state = React.useSyncExternalStore(store.subscribe, store.get, store.get)

      if (state !== "open") return null
      return h(FindWidget, {
        t: t,
        openSession: openSession,
        store: store,
        onClose: function () { store.set("closed") },
      })
    }

    /** Minimal external store: value + subscriber set (state: closed | min | open). */
    function createOpenStore() {
      let value = "closed"
      const listeners = new Set()
      const emit = function () { listeners.forEach(function (fn) { try { fn() } catch (error) { console.warn("[session-find]", error) } }) }
      return {
        get: function () { return value },
        set: function (next) { if (next === value) return; value = next; emit() },
        subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn) } },
      }
    }

    return {
      inject: ["slots", "locale"],
      apply(ctx) {
        const openStore = createOpenStore()

        ctx.effect(function () { return ctx.locale.register(NS, { zh: zh, en: en }) }, "session-find: dictionaries")
        ctx.effect(function () { return installStyle() }, "session-find: stylesheet")

        // Mirror the Host archive set into the overlay so archived hits can be
        // labelled and refused before they navigate anywhere.
        ctx.inject(["workspaces", "sessions"], function (scope) {
          scope.effect(function () {
            const store = scope.workspaces && scope.workspaces.list
            if (!store || typeof store.subscribe !== "function") return
            const sync = function () {
              const snapshot = typeof store.getSnapshot === "function" ? store.getSnapshot() : null
              setArchived(snapshot && snapshot.archivedSessionIds)
              const listStore = scope.sessions && scope.sessions.list
              const ls = listStore && typeof listStore.getSnapshot === "function" ? listStore.getSnapshot() : null
              if (ls && Array.isArray(ls.ids)) setKnown(ls.ids)
              if (snapshot && snapshot.workspaceCounts) setWorkspaceCounts(snapshot.workspaceCounts)
            }
            sync()
            const unsubs = [store.subscribe(sync)]
            const listStore = scope.sessions && scope.sessions.list
            if (listStore && typeof listStore.subscribe === "function") {
              const syncList = function () {
                const ls = typeof listStore.getSnapshot === "function" ? listStore.getSnapshot() : null
                if (ls && Array.isArray(ls.ids)) setKnown(ls.ids)
              }
              syncList()
              unsubs.push(listStore.subscribe(syncList))
            }
            return function () { unsubs.forEach(function (fn) { try { fn() } catch (e) {} }) }
          }, "session-find: archived sessions")
        })

        const t = ctx.locale.bind(NS)

        const openSession = function (sessionId) {
          const workspace = ctx.get && ctx.get("uiWorkspace")
          if (workspace && typeof workspace.openSession === "function") { workspace.openSession(sessionId); return }
          const nav = ctx.get && ctx.get("workspaceNavigation")
          if (nav && typeof nav.openSession === "function") nav.openSession(sessionId)
        }



        // Official pattern (ui-approval / ui-layout / open-in-app): the command
        // lives in a child scope that declares the service it reads. Touching
        // ctx.shortcuts directly would hit the ReflectService trap and throw
        // `cannot get property "shortcuts" without inject`.
        ctx.inject(["shortcuts"], function (scope) {
          scope.effect(function () {
            return scope.shortcuts.register({
              id: COMMAND_ID,
              label: function () { return t("command.label") },
              aliases: ["search", "find", "搜索", "查找", "全文搜索"],
              defaults: {
                "desktop:macos": { code: "KeyF", modifiers: ["primary"] },
                "desktop:windows": { code: "KeyF", modifiers: ["primary"] },
                "desktop:linux": { code: "KeyF", modifiers: ["primary"] },
                // web profiles cannot use primary+shift on KeyF: the host's
                // session.fork command already defaults to it on web:macos and
                // web:windows, and shortcuts.register() throws
                // "Conflicting shortcut defaults" on any overlapping default,
                // which fails the whole ui-workspace entry and aborts boot.
                "web:macos": { code: "KeyF", modifiers: ["primary", "alt"] },
                "web:windows": { code: "KeyF", modifiers: ["primary", "alt"] },
              },
              regions: ["page", "editable"],
              modals: [],
              resolve: function () {
                return { status: "handled", run: function () { openStore.set("open") } }
              },
            })
          }, "session-find: shortcuts command")
        })

        ctx.slots.inject("shell.overlay", function () {
          return ctx.slots.register({
            name: "shell.overlay",
            id: "session-find",
            locale: NS,
          }, function () {
            return h(OverlayHost, { t: t, openSession: openSession, store: openStore })
          })
        })

      },
    }
  },
})