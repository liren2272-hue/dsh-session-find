# dsh-session-find

Ctrl+F 跨会话全文搜索 —— 给 DeepSeek Harness 的本地检索插件。

按一次 `Ctrl+F`，在会话面板顶部弹出一个查找条，跨**全部历史会话正文**、Mnemon 记忆、项目文档、运行时记忆做检索，命中会话可一键跳转并高亮命中的那一段。

## 它和别的搜索插件有什么不同

- **Go 写的位图倒排索引**，不是 SQLite FTS5。语料约 70 MB / 950 个会话，建索引 6.8 秒，索引文件 78 MB；常驻进程加载后单次查询 **0–5 ms**。
- **短词可用**。FTS5 的 trigram 分词对 2 个汉字的查询零命中，位图倒排没有这个问题。
- **按来源分 Tab**：工作区对话 / 记忆 / 项目文档 / 运行时记忆，各自独立索引、独立查询。
- **给 Agent 用的工具** `search_session_text`，模型可以自己翻你的历史对话。
- **模糊匹配**：错字容忍（OSA 编辑距离）与子序列（`wrkspc` → `workspace`），只在精确零命中时回退。

## 安装

```bash
cd ~/.dsh/profiles/desktop
dsh plugin --profile desktop add /path/to/dsh-session-find
```

装完重启 DSH。首次启动会在后台导出语料并建索引，约 10 秒；期间按 Ctrl+F 会提示正在建索引。

数据目录：`~/.dsh/dsh-session-find/`（语料 `corpus-*.jsonl` 与索引 `index-*.gob`，可随时删除重建）。

## 用法

| 操作 | 效果 |
| --- | --- |
| `Ctrl+F` | 打开查找条 |
| `Esc` | 关闭 |
| `↑` / `↓` | 切换命中 |
| `Enter` 或单击 | 会话：跳转并高亮命中段；其它来源：用系统默认程序打开文件 |
| 点 Tab | 切换来源 |
| `Ab / ab / →` 按钮 | 模糊匹配三态：关闭 / 错字容忍 / 子序列 |

点击查找条以外的地方会自动关闭。

### 给 Agent 的工具

`search_session_text(query, kind?, limit?, fuzzy?, matchCase?)`

- `kind`：`session` / `memory` / `document` / `runtime`，默认全部
- `limit`：1–50，默认 10
- `fuzzy`：`off` / `typo` / `subsequence`，默认 `off`
- 返回每条命中的来源、标题、工作区、会话 id 与命中片段

## 架构

```
客户端 (client.js)                宿主 (index.js)             引擎 (Go)
  Ctrl+F ──► shell.overlay 浮层  ──► POST /dsh-session-find/search
                                      │  按来源分发
                                      ├─► session  server  ──► 位图倒排 AND 交集 + IDF 排序
                                      ├─► memory   server
                                      ├─► document server
                                      └─► runtime  server
```

- **宿主**：启动 2 秒后把各来源导出成 JSONL 语料，用 Go 引擎建索引，再常驻一个 `server` 子进程；查询走 stdin 逐行 JSON、stdout 逐行 JSON，避免每次查询重新加载 78 MB 索引。
- **引擎**：对每个文档取 rune n-gram（中文 2-gram、英文按词），位图置位；查询时对所有 gram 的位图做 AND 交集，按 `IDF = 1/(1+DF/N)` 求和排序。
- **客户端**：只做 UI 与请求，通过 `shell.overlay` 槽位注册浮层，用 `React.useSyncExternalStore` 管理开合状态。

## 索引的四个来源

| 来源 | 数据 | 跳转 |
| --- | --- | --- |
| 工作区对话 | `~/.dsh/sessions/**/session.v4.jsonl.zstd` | 跳转会话并高亮命中段 |
| 记忆 | `~/.mnemon/data/*/mnemon.db` 的 insights 表 | 用系统默认程序打开 |
| 项目文档 | `~/.mnemon/documents/` | 用系统默认程序打开 |
| 运行时记忆 | `~/.mnemon/runtime/MEMORY.md`、`USER.md` | 用系统默认程序打开 |

会话文件是**多帧追加**的 zstd 流，必须跨帧解压才能拿到完整正文。

## 安全

五个 HTTP 路由（search / status / open / probe / page）全部 `auth: 'required'`，并在 handler 内校验 `peer.principal.kind === 'owner'`，非所有者返回 403。

## 构建引擎

需要 Go 1.21+。

```bash
cd /path/to/repo
go build -o engine/session-find-engine.exe src/search_engine_v2.go   # Windows
go build -o engine/session-find-engine      src/search_engine_v2.go   # macOS / Linux
```

引擎源码在 `src/search_engine_v2.go`。宿主启动时会用 `engine/kind-probe.jsonl` 探测当前二进制是否支持 `kind` 字段，不支持就自动退回旧二进制。

## 快捷键冲突

宿主的 `ShortcutRegistry.register()` 会遍历 desktop/web × macos/windows/linux 六个 profile 校验默认键位，任一重叠就抛 `Conflicting shortcut defaults` 并导致启动中止。官方 `session.fork` 在 web profile 占用了 `primary+shift+F`，所以：

- 桌面端：`primary+F`（Ctrl+F）
- web 端：`primary+alt+F`（Ctrl+Alt+F）

改键走「通用设置 → 通用快捷键 → 跨会话全文搜索」。

## License

MIT
