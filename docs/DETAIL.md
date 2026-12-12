# 回退与压缩 / Rewind & compaction

在 Web GUI 会话里输入 `/rewind`，或在会话中双击 Esc，打开面板。面板底部是横向操作条，用左右方向键或点击切换：

**文件与对话 · 对话 · 文件 · 压缩此后 · 压缩此前**

如果最近一次回退仍可撤销，页脚左侧还会显示「撤销上次回退」按钮。上下方向键选择轮次，Enter 执行。三种回退模式：

- **文件**：每个轮次开始时，插件用私有 Git 对象库对仓库工作树做一次快照（不改动仓库自己的 index、objects、refs 和提交历史）。恢复时重新读取当前工作树，与快照做 `diff-tree`，把差异路径精确写回或删除。
- **对话**：在当前会话内把模型可见的对话面收回到该轮之前（会话日志只追加，不删历史）。尾部由一个空的 `developer/message` 切点替换（不产生模型消息，也不写回退提示/marker），所以模型前缀就是该轮之前的内容。同一 Session、同一 Agent 继续工作。
- **压缩此后 / 压缩此前**：用当前路由模型把选中区间压成一条摘要，并按 DSH 的标准压缩事务写入：`compaction/start` → `compaction/summary` → 替换型 `user/message`（`surfaceOp: replace`，source 为 `compact-checkpoint`）→ `compaction/end`，`turn` 为 `null`。模型看到的该段历史被摘要替换；转录在真正的压缩落点显示 DSH 原生的可展开「上下文已压缩」标记（压缩此前落在目标轮开始处，压缩此后落在该轮开始处并同时收起其后的转录，使可见历史与模型上下文一样结束在摘要上）。`/rewind` 命令的结果文本、JSON 和内部 list 调用不再出现在转录里。

「压缩此后」把**选中轮次及之后**的可见对话压成摘要，之前的原文保留；「压缩此前」把**该轮之前**的可见对话压成摘要，该轮及之后的原文保留。轮次边界天然是工具调用/结果的完整边界。

**无文件变更时隐藏文件模式**：该轮没有可用检查点，或当前工作树已经与检查点树一致时，操作条只保留「对话 / 压缩此后 / 压缩此前」；「压缩此前」在选中轮次之前没有可见内容时也会隐藏。

**压缩之前轮次的对话回退**：同一会话无法撤销 surface 替换，因此对已被压缩覆盖的轮次，插件会重建压缩前的消息：一个空的 `developer/message` 切点（来源 `rewind-cut`，不产生模型消息）用 `replace` 替换压缩后的整段尾部，所有重建消息按顺序作为新的 `append` 副本写在它后面。这样 surface 变成 `[公共前缀, 切点, 重建消息...]`，没有额外的回退标记；副本保留原来的消息来源（user 提示仍是 user 行，注入上下文仍是 context 行），模型只看到原文，实际历史按模型顺序显示这些行，其中恢复的压缩 checkpoint 由共享 UI 显示为原生压缩卡片而不是展开的用户消息。assistant 消息和切点必须落在打开的 turn/step 内，因此重建副本写在一段带 `rewindReplay` 标记的内部 turn 里，并按恢复消息的最终来源 `turn:step` 开 step（嵌套重放会沿副本 id 链找到原始事件；否则同一 step 里的多个 assistant 副本会在原生 Chat 中互相覆盖），同时补齐配对的 `tool/call`，否则日志会在下次加载时报 `assistant/message does not match an open turn and step`；写入后同时把宿主的 turn 游标推进到该内部 turn，下一轮真实 turn 从其后编号，否则会复用编号、重载时报 `turn/start does not open the expected turn`。面板不会列出这段内部 turn。若目标轮之前没有任何可见消息，则只写空切点、不产生副本。模型与转录都回到压缩前，不新建会话，后台任务不变。副本会占用日志空间，并重写该段 prompt 前缀（后续请求需要重建缓存）。

**撤销回退**：`/rewind undo`（或面板底部的「撤销上次回退」）把最近一次成功回退的文件和对话恢复到回退之前，仍在同一会话内。只支持一级，且要求回退之后没有任何进展：插件保存回退完成时的完整 surface 哈希和回退后工作树字段，undo 时两者都必须仍一致；发过新消息、跑过压缩、手改过文件都会拒绝，报「回退之后会话已变化」。撤销写入一个空的 `developer/message`（来源 `rewind-undo`，不产生模型消息）替换回退产生的表面节点，并把被回退遮掉的消息副本追加在同一段带 `rewindReplay` 标记的内部 turn 里（副本按需补齐 `tool/call`，并同步推进宿主 turn 游标），所以模型前缀回到回退前，日志仍可重载。撤销恢复的 checkpoint 副本在默认转录里隐藏，在实际历史里按模型顺序显示为原生压缩卡片（不展开成用户消息）；拒绝原因会本地化，被拒绝的撤销入口不再出现，直到下一次回退。undo 记录保存在插件存储（`~/.dsh/rewind`）里，成功后清空；没有 redo，输入框草稿不变。回退后先改过工作树再 undo 会被拒绝，避免把回退后的编辑一起抹掉；文件回退若有跳过的 gitlink 路径，工作树可能与记录字段不同，undo 同样会拒绝。

**转录行为**

- 文件/对话回退成功后约 4.5 秒浮层确认，失败约 7 秒错误浮层；错误不再回显成会话行（`--dry-run` 的预览行仍保留）。
- 被回退隐藏的消息仍完整保留在会话日志与 API/审计数据里，只是不再出现在 Chat 转录和模型上下文中；压缩前重放产生的副本同样要隐藏：旧尾部由空切点的范围隐藏，副本由 `rewind-replay-*` 消息 id 隐藏。实际历史模式反过来显示副本、隐藏旧行，恢复的 checkpoint 显示为压缩卡片。旧版本写入的 `rewind-checkpoint` 提示会在下一次回退重建前缀时从重建列表里剔除，新回退不再产生。压缩的摘要标记落在压缩边界，展开可看摘要；「压缩此后」还会把被收起的尾部从转录中隐藏。
- 面板会用一次内部的 `/rewind list --json --brief` 刷新每轮的文件变更状态，该命令行在转录里自动隐藏。
- 对话/文件与对话回退成功后，目标轮第一条用户提示的文本会放回输入框（替换现有草稿），方便编辑后重新发送；图片和文件附件不会重建。

**保证**

1. **不打断后台任务**：插件从不取消运行中的轮次、jobs、子代理或进程；前台轮次未结束时只拒绝操作，由你决定是否停止。后台任务继续在原会话运行，结果作为新轮次追加。
2. **普通回退不丢 prompt 缓存**：对话回退只追加一个空的 `developer/message` 切点（不产生模型消息），既有请求前缀逐字节不变；压缩前的重放会改写该段前缀，需要重建缓存（见上一节）。
3. **压缩会改写被替换的那段**：摘要替换必然改变该段前缀，后续请求需要重建这段缓存；其余历史、同一 Session/Agent 与后台任务不受影响。压缩同样以空闲维护任务运行，不会打断后台任务。

## 命令

```text
/rewind                                              用法说明
/rewind list [--json]                                列出可回退的轮次、文件状态与是否已被回退/压缩
/rewind apply <turn> [--files] [--conversation] [--compact-before|--compact-after] [--dry-run] [--json]
/rewind undo [--dry-run] [--json]                    撤销最近一次成功回退
```

- 不带模式时默认同时回退文件和对话；`--files`、`--conversation` 只做其中一项；`--compact-before` / `--compact-after` 做压缩，不能与文件/对话模式同时使用。
- `--dry-run` 只预览：文件/对话模式不写入、不替换；压缩模式不调用模型，只报告区间条目数与估算 tokens（有 token meter 时）；undo 只校验并报告将恢复的内容。
- 已被更早回退隐藏的轮次不会出现在面板里，宿主也拒绝把对话/压缩再次落到这些轮次上（`--files` 仍可用）。
- 已被更早压缩覆盖的轮次仍显示在面板里：文件原地恢复；「对话 / 文件与对话」会在原会话重放压缩前的历史（不新建会话）；压缩模式不提供。
- `undo` 撤销最近一次成功回退；只支持一级，回退之后有任何新进展（新轮次、压缩、surface 变化、工作树改动）都会拒绝。成功后记录清空，不能 redo。
- 会话正在跑（前台一轮未结束）时拒绝执行，不会替你中断。
- 子代理会话不可回退/压缩。

## 压缩的前提与失败

- 目标轮次必须已结束，Agent 空闲，且没有另一个压缩正在进行（共享的 `compaction/start` 锁）。
- 需要当前会话已经路由过一次模型（或 Agent 配置了 provider/model），并且宿主挂载了 token meter；否则命令返回「压缩不可用」。
- 摘要调用复用会话的 system prompt、tools 前缀与路由，输出上限 8192 tokens；期间由维护任务挡住新的唤醒输入。
- 摘要失败、被取消或区间在等待期间变化时，事务会写入带 `error` 的 `compaction/end`，模型可见对话面保持不变，错误通过浮层/命令结果报告。

## 文件回退的范围

- 覆盖仓库根目录下的整棵工作树：tracked 文件、未忽略的 untracked 文件，包括通过 bash、子代理或手动方式产生的改动。
- 不覆盖：`.gitignore` 忽略的文件、仓库外的文件、子模块（gitlink）内部。
- 恢复的是该轮**开始时**的整棵工作树，因此检查点之后的手动或 shell 改动也会被还原；面板中会说明这一点。正在运行的任务此后写入的文件同样会被覆盖。
- 只还原工作树，不移动 HEAD、不改 index、不删除提交。
- 需要本机可用的 `git`，且会话工作目录位于 Git 仓库内；否则文件回退不可用，对话/压缩照常。
- 面板没有逐文件预览；失败时命令结果会列出路径样本，对话回退不会在文件失败后继续。

## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 是否启用插件 |
| `storageDir` | `~/.dsh/rewind` | 检查点与会话索引的本地目录 |
| `timeoutMs` | `30000` | 单条 git 命令超时 |
| `outputMaxBytes` | `8388608` | 单条 git 命令保留的输出上限 |
| `maxPathsPerRestore` | `1000` | 一次文件回退允许的最大路径数，超出则拒绝 |
| `retentionDays` | `30` | 会话索引保留天数；过期索引与无引用的对象目录会被清理 |


## 与 gooftokenUi.history 的边界

rewind 只计算自己的领域状态：哪些日志区间被回退隐藏（`surface` 或普通区间）、哪些消息是 `rewind-replay` 副本及其原始 seq、哪些压缩是插件自己发起的（checkpoint、锚点、摘要）。这些以一个整体对象提交：

```js
ctx.gooftokenUi.history.setEffects('rewind', sessionId, {
  hideRanges: [{ start, end, surface }],
  mirrors: [{ copySeq, originalSeq }],
  markers: [{ id, checkpointSeq, anchorSeq }],
})
```

区间内的哪些事件真正需要隐藏、哪些事件必须保留（压缩生命周期记录、宿主问题回复、被重写的提示词）、镜像副本与原件的显示关系、标记卡片节点、Chat 轮次导轨，全部由 `@gooftoken/dsh-gooftoken-ui` 负责。rewind 在结构变化时提交一次；没有效果时提交 `undefined` 清除。

回退/压缩完成后的浮层提示同样来自这个库：rewind 只调用 `ctx.gooftokenUi.toast.show({ tone, title, body, actions, holdMs })` 提交已本地化的文案，位置、样式、计时和声明位置由库负责。成功的文件/对话回退会在 toast 上带一个「撤销」按钮，点击后执行 `/rewind undo --json`，撤销结果由同一条 `command/done` 通道再以 toast 报告；撤销 toast 按实际恢复的半边措辞（仅文件/仅对话/两者）；没有产生任何变化的回退（例如工作树本已一致）不提供撤销按钮；压缩与撤销本身不再提供该按钮。

## 限制

- 打开面板会对每个检查点做一次当前树比对（每个仓库一次工作树快照），仓库很大时会有短暂延迟；比对失败时文件模式仍显示，由执行阶段报告具体错误。
- 压缩会消耗一次模型调用，并可能耗时数十秒；关闭面板不会中止已经开始的操作，结束后仍会显示浮层。
- 与 `dsh-workspace-changes` 同时启用时，每轮会各做一次 Git 快照；若不需要变更卡片可关闭它以减少开销。
- 转录隐藏是客户端展示层的收缩，不是删除日志：回退隐藏旧尾部；「压缩此后」把被摘要的尾部一起收起，「压缩此前」保留原文。插件只把语义效果（隐藏区间、重放副本、自己的压缩标记）交给共享的 `gooftokenUi.history` 服务，由它决定原生事件如何认领、压缩卡片如何生成、轮次导轨如何过滤；本插件不再识别原生事件类型，也不注册 Conversation Definition。
- undo 只支持一级且必须在会话继续前进之前使用；undo 本身不可撤销。撤销会追加消息副本、重写该段 prompt 前缀（下一次请求需重建缓存），并占用日志空间。未保存草稿、后台任务和子代理不会被改动。
- 与 `dsh-claude-style` 或市场上的 `dsh-rewind` 同时启用时各自记录，互不感知。
- Web 半边依赖 `@gooftoken/dsh-gooftoken-ui` 提供的历史服务：它未安装或未启用时，插件不注册 `/rewind` 面板和浮层，而是在页面底部提示缺失并给出安装命令；Host 端的 `/rewind` 命令不受影响。运行中关闭提供者会立即显示提示，重新启用后提示消失并恢复面板，无需刷新页面。

---

## English

Type `/rewind` in a Web GUI session, or double-press Escape, to open the picker. A horizontal action bar switches with the left/right arrows or a click:

**Files & conversation · Conversation · Files · Compact after · Compact before**

When the last rewind can still be undone, an **Undo last rewind** button appears on the left of the footer. Up/down select a turn; Enter applies. Three kinds of action:

- **Files**: each turn start snapshots the repository work tree into a private Git object store (the repository's index, objects, refs, and commits are never touched). A restore re-reads the current work tree, diffs it against the checkpoint tree, and writes or deletes the changed paths.
- **Conversation**: a surface replacement returns the model-visible conversation to before that turn inside the same session. The tail is replaced by an empty `developer/message` cut node (no model message, no rewind marker), so the model prefix is exactly the pre-turn prefix. The same Session and Agent keep working.
- **Compact after / Compact before**: the routed model condenses the selected span into one summary, written as a standard DSH compaction transaction: `compaction/start` → `compaction/summary` → a replacement `user/message` (`surfaceOp: replace`, source `compact-checkpoint`) → `compaction/end`, with `turn: null`. The model sees the summary instead of that span; the transcript shows DSH's native expandable "context compacted" marker at the real compaction boundary (the target turn's start for both modes; "compact after" also collapses the summarized tail so the visible history ends at the summary like the model context). `/rewind` result text, JSON, and internal list calls no longer appear in the transcript.

**Compact after** summarizes the selected turn and everything after it, keeping the earlier conversation verbatim; **Compact before** summarizes everything before it, keeping that turn and everything after verbatim. Turn boundaries are complete tool-call/result boundaries.

**File modes hide themselves when there is nothing to restore**: no usable checkpoint, or the work tree already matches the checkpoint tree. "Compact before" is also hidden when the selected turn has no earlier visible content.

**Conversation rewind before a compaction**: the surface fold cannot un-shadow a replaced range, so for a turn a compaction already covered the plugin rebuilds the pre-compaction messages. An empty `developer/message` cut node (`rewind-cut`, no model message) replaces the compacted tail, and every rebuilt message is appended after it as a fresh append-surface copy; no surface marker is written. Copies keep their original message source, so user prompts stay user rows and context injections stay context rows; actual history shows them in model order and renders a restored compaction checkpoint as the native compaction card instead of an expanded user bubble. The cut head carries a local source tag (the model sees the original text only), the transcript hides the old tail from that tag's range, and the fresh copies are hidden by their `rewind-replay-*` message ids. The model and transcript return to the pre-compaction state without creating a session; background work is untouched. The copies occupy log space (assistant stream evidence is not duplicated) and rewrite that part of the prompt prefix, so the next request rebuilds it.

**Undo**: `/rewind undo`, or the picker's **Undo last rewind** button, restores the files and conversation of the last successful rewind in the same session. It is one level and requires that nothing moved since: the plugin stores the complete surface hash and the work tree the rewind left behind, and both must still match. A new turn, a compaction, or a manual file edit refuses the undo. Undo writes one empty `developer/message` (`rewind-undo`, no model message) that replaces the rewind's surface nodes, and appends copies of the messages the rewind shadowed inside one tagged internal turn (copied assistants carry matching `tool/call` records), so the model prefix returns to its pre-rewind state and the log still reloads. The internal turn uses one step per restored source turn:step (nested replay chains are resolved to their original events), because the native Chat keys one Assistant node per turn:step and would otherwise fold later replies into earlier ones. A restored checkpoint copy renders as the native compaction card before its reply in actual history (and stays hidden in the default transcript); refusals are localized and a refused undo entry disappears until the next rewind. The record lives in the plugin store and is cleared after success; there is no redo, and the composer draft is untouched. A work-tree edit after the rewind is refused rather than overwritten; a file rewind that skipped gitlink paths may leave the tree unequal to the recorded post-rewind tree, which also blocks undo.

The Web half depends on the history service from `@gooftoken/dsh-gooftoken-ui`; when that plugin is missing or disabled, the plugin still loads but shows a bottom reminder naming the missing plugin and the install command instead of registering the picker and toasts. The reminder follows the provider at runtime: disabling it later shows the reminder, and re-enabling it hides the reminder and restores the picker without a page reload. The Host `/rewind` command is unaffected.

**Transcript behavior**

- A file/conversation rewind confirms with a ~4.5s toast; failures use a ~7s error toast instead of an echoed command row (`--dry-run` preview rows stay).
- Messages hidden by a rewind stay in the session log and API/audit data; they leave the Chat transcript and the model context. Replay copies are hidden by their message ids and the old tail by the cut head's range; actual history shows the copies instead and renders restored checkpoints as compaction cards. Old `rewind-checkpoint` markers from earlier versions are dropped when a rewind next rebuilds the prefix; new rewinds no longer write them. Compaction itself is model-context-only: it does not hide transcript history, and its marker stays and expands to the summary.
- The picker refreshes per-turn file state with one internal `/rewind list --json --brief`; that command row is suppressed in the transcript.

**Guarantees**

1. **Background work is not interrupted**: running turns, jobs, subagents, and processes are never cancelled. An action is refused while a foreground turn runs; background work keeps running and its results arrive as new turns.
2. **Plain rewinds preserve the prompt cache**: a conversation rewind that does not replay a compacted prefix appends only an empty `developer/message` cut node, which produces no model message, so the request prefix is unchanged. The pre-compaction replay rewrites that prefix and rebuilds it; it adds no marker message of its own.
3. **Compaction rewrites the replaced span**: the summary necessarily changes that part of the prefix, so the next request rebuilds that part of the cache; the rest of the history, the same Session/Agent, and background work are unaffected. Compaction runs as an idle maintenance task too.

**Command**

```text
/rewind list [--json]
/rewind apply <turn> [--files] [--conversation] [--compact-before|--compact-after] [--dry-run] [--json]
/rewind undo [--dry-run] [--json]
```

- With no mode, both files and conversation are rewound. `--compact-before` / `--compact-after` cannot be combined with a file or conversation mode.
- `--dry-run` previews only: no file writes and no surface replacement; a compaction dry run reports the item count and estimated tokens (when a meter is mounted) without calling the model; an undo dry run validates and reports what it would restore.
- Turns already hidden by an earlier rewind are omitted from the picker and refused for conversation/compaction; `--files` still works on them.
- Turns already shadowed by an earlier compaction stay in the picker: files restore in place, while conversation / files & conversation replay the pre-compaction history into this session (compaction modes are not offered).
- `undo` reverses the last successful rewind, one level only. It is refused after any later progress (a new turn, a compaction, a surface change, or a work-tree edit), and the record is cleared on success; there is no redo.
- Rewind is refused while a foreground turn runs; subagent sessions are not supported.

**Compaction preconditions**

- The target turn ended, the Agent is idle, and no other compaction holds the shared `compaction/start` lock.
- A routed provider/model exists (a previous turn was routed, or AgentOptions supplies both) and the Host mounts a token meter; otherwise the command reports compaction as unavailable.
- The summary call replays the session's system prompt and tools prefix with the routed model (8192 output-token cap); maintenance withholds new waking input while it runs.
- On a summary failure, cancellation, or a changed span, the transaction writes `compaction/end` with `error` and leaves the model-visible surface untouched; the error is reported through the toast and command result.

**File scope**

- The whole work tree under the repository root, including tracked files, unignored untracked files, and changes made through bash, subagents, or by hand.
- Not covered: ignored files, files outside the repository, submodule contents.
- Restoring a turn restores the work tree at that turn start, so later shell or manual edits (and files written by running jobs) are reverted too; the picker states this. HEAD, the index, and commits are untouched.
- Requires a usable `git` and a session working directory inside a repository; conversation rewind and compaction still work without them.
- There is no per-file preview; failures list path samples and the conversation is not rewound after a file failure.

**Configuration**: `storageDir=~/.dsh/rewind`, `timeoutMs=30000`, `outputMaxBytes=8388608`, `maxPathsPerRestore=1000`, `retentionDays=30`.

**Limits**: opening the picker compares the current tree for every checkpoint (one work-tree snapshot per repository), which can take a moment in very large repositories; if the comparison fails the file modes stay visible and the apply reports the concrete error. Compaction costs one model call and may take tens of seconds; closing the picker does not abort a started action, and its toast still appears. Transcript hiding is a client-side view contraction submitted to the shared `gooftokenUi.history` service, not log deletion; the left turn rail is still the native rail over the Host `turnOutline` projection, but the shared `gooftokenUi.history` service filters out pre-rewind/pre-compaction turns and the internal replay turn with the same ranges, without replacing the rail. Undo is one level, must be used before the session moves on, and is not itself undoable; it appends message copies and rewrites that part of the prompt prefix. Running alongside `dsh-workspace-changes` doubles the per-turn Git snapshot work; running alongside `dsh-claude-style` or the market `dsh-rewind` records checkpoints independently.
