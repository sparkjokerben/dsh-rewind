window.__ModuleLoader__.load({
  id: '@gooftoken/dsh-rewind',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'rewind'
    const TURNS = 'turnOutline'
    /** Plugin that owns the shared history service this half cannot run without. */
    const REQUIRED_PLUGIN = '@gooftoken/dsh-gooftoken-ui'
    /** Bounded wait for a late-activating provider before the reminder appears. */
    const DEPENDENCY_RETRY_MS = 300
    const DEPENDENCY_RETRIES = 10
    /** Keep watching an established provider so a runtime disable is reported too. */
    const REMOVAL_POLL_MS = 1000

    const zh = {
      title: '倒带',
      intro: '把文件、对话或上下文压缩到更早的轮次。',
      checkpoints: '检查点',
      empty: '还没有可回退的轮次。',
      listUnavailable: '暂时读不到本会话的轮次，稍后重试。',
      files: '文件',
      conversation: '对话',
      both: '文件与对话',
      compactBefore: '压缩此前',
      compactAfter: '压缩此后',
      modeLabel: '操作方式',
      filesHint: '恢复此轮开始时的整棵 Git 工作树；此后经 shell 或手动产生的改动也会一并还原，.gitignore 忽略的文件除外。',
      conversationHint: '回退此轮及之后的对话；历史仍保留在日志中。',
      compactBeforeHint: '把此轮之前的对话压成摘要；此轮及之后的原文保留。',
      compactAfterHint: '把此轮及之后的对话压成摘要；之前的原文保留。',
      cacheHint: 'Prompt 缓存不受影响：既有请求前缀不会被重写。',
      compactCacheHint: '压缩会改写被替换的那段上下文，后续请求需要重建这段缓存。',
      keepRunning: '后台任务、子代理和进程不会受影响。',
      restoreWriters: '正在运行的任务可能已在检查点之后写入文件，本次恢复会连同这些写入一起还原。',
      busyRunning: '当前轮次仍在运行；请先停止它再回退，后台任务不受影响。',
      cancel: '取消',
      apply: '回退',
      applying: '正在回退…',
      undo: '撤销上次回退',
      undoing: '正在撤销…',
      undoHint: '撤销最近一次回退：文件和对话恢复到回退之前。回退之后如果已有新进展，则不能撤销。',
      undoTitle: '已撤销上次回退',
      undoBody: '文件和对话已恢复到上次回退之前。',
      undoBodyFiles: '文件已恢复到上次回退之前；对话未变。',
      undoBodyConversation: '对话已恢复到上次回退之前；文件未变。',
      undoFailed: '撤销失败：{message}',
      undoFailedTitle: '撤销失败',
      undoStaleFiles: '撤销之后工作树又发生了变化，撤销会丢弃这些改动。',
      undoStaleConversation: '撤销之后对话又发生了变化，已不能撤销。',
      undoStale: '这次回退已不能撤销。',
      undoNone: '没有可撤销的回退。',
      undoAction: '撤销',
      compact: '压缩',
      compacting: '正在压缩…',
      notRegistered: '宿主端未注册 /rewind：请确认 rewind 插件已启用。',
      requestFailed: '请求失败：{message}',
      failed: '回退失败：{message}',
      compactFailed: '压缩失败',
      failedGeneric: '回退失败。',
      filesHidden: '此轮没有可恢复的文件变更，已隐藏文件选项。',
      compactedHint: '此轮已被压缩；文件可原地恢复，对话回退会在当前会话重放压缩前的历史。',
      replayHint: '回退会在当前会话里重放压缩前的历史。',
      replayCacheHint: '重放会改写此段上下文，后续请求需要重建这段缓存。',
      filesDetecting: '正在检查此轮的文件变更…',
      select: '选择要回退到的轮次',
      markerTitle: '已回退到第 {turn} 轮之前',
      markerBody: '此轮及之后的消息已从转录和模型上下文中隐藏；后台任务仍在原会话继续运行。',
      filesToastTitle: '已恢复第 {turn} 轮的文件',
      filesToastBody: '工作树已恢复到此轮开始时的状态；对话未变。',
      compactBeforeToast: '已压缩第 {turn} 轮之前的对话',
      compactAfterToast: '已压缩第 {turn} 轮及之后的对话',
      compactToastBody: '已用摘要替换 {items} 项历史（约 {tokens} tokens）。',
      compactToastBodyUnknown: '已用摘要替换 {items} 项历史。',
      missingTitle: '缺少 GoofToken UI 插件',
      missingBody: '倒带依赖 {plugin} 提供的历史服务；它未安装或未启用时，本插件无法运行。请在「插件」页安装并启用它，然后刷新页面。',
      missingCommand: 'dsh plugin add {plugin}',
    }

    const en = {
      title: 'Rewind',
      intro: 'Restore files, rewind the conversation, or condense context at an earlier turn.',
      checkpoints: 'Checkpoints',
      empty: 'No rewindable turns yet.',
      listUnavailable: 'The turn list is unavailable right now. Try again in a moment.',
      files: 'Files',
      conversation: 'Conversation',
      both: 'Files & conversation',
      compactBefore: 'Compact before',
      compactAfter: 'Compact after',
      modeLabel: 'Action',
      filesHint: 'Restores the whole Git work tree at that turn start, including later shell or manual edits; files ignored by .gitignore are not covered.',
      conversationHint: 'Truncates the model context inside this session; history stays in the log and transcript.',
      compactBeforeHint: 'Summarizes the conversation before this turn; the turn and everything after stay verbatim.',
      compactAfterHint: 'Summarizes this turn and everything after it; the earlier conversation stays verbatim.',
      cacheHint: 'The prompt cache stays valid: the existing request prefix is not rewritten; the rewind appends only an empty cut node with no model message.',
      compactCacheHint: 'Compaction rewrites the replaced span, so the next request rebuilds that part of the prompt cache; background work is untouched.',
      keepRunning: 'Background jobs, subagents, and processes are not cancelled; they keep running in this session.',
      restoreWriters: 'Running jobs may have written files after the checkpoint; this restore reverts those writes too.',
      busyRunning: 'A turn is still running. Stop it before rewinding; background jobs are not affected.',
      cancel: 'Cancel',
      apply: 'Rewind',
      applying: 'Rewinding…',
      undo: 'Undo last rewind',
      undoing: 'Undoing…',
      undoHint: 'Undo the last rewind: files and conversation return to their state before it. Once the session has moved on, undo is unavailable.',
      undoTitle: 'Undid the last rewind',
      undoBody: 'Files and conversation are back to their state before the rewind.',
      undoBodyFiles: 'Files are back to their state before the rewind; the conversation was not undone.',
      undoBodyConversation: 'Conversation is back to its state before the rewind; files were not undone.',
      undoFailed: 'Undo failed: {message}',
      undoFailedTitle: 'Undo failed',
      undoStaleFiles: 'The work tree changed after the rewind; undo would discard those changes.',
      undoStaleConversation: 'The conversation moved on after the rewind; undo is no longer available.',
      undoStale: 'This rewind can no longer be undone.',
      undoNone: 'Nothing to undo.',
      undoAction: 'Undo',
      compact: 'Compact',
      compacting: 'Compacting…',
      notRegistered: 'The Host does not register /rewind. Make sure the rewind plugin is enabled.',
      requestFailed: 'Request failed: {message}',
      failed: 'Rewind failed: {message}',
      compactFailed: 'Compaction failed',
      failedGeneric: 'Rewind failed.',
      filesHidden: 'No file changes are restorable at this turn; the file options are hidden.',
      compactedHint: 'This turn was condensed by a compaction; files restore in place, and a conversation rewind replays the pre-compaction history in this session.',
      replayHint: 'The rewind replays the pre-compaction history into this same session; no new session is created and background work is untouched.',
      replayCacheHint: 'The replay rewrites that part of the prompt, so the next request rebuilds it in the cache.',
      filesDetecting: 'Checking file changes for this turn…',
      select: 'Select the turn to return to',
      markerTitle: 'Rewound to before turn {turn}',
      markerBody: 'That turn and later messages are hidden from this transcript and the model context; background work keeps running.',
      filesToastTitle: 'Files restored to before turn {turn}',
      filesToastBody: 'The work tree is back at that turn start; the conversation was not rewound.',
      compactBeforeToast: 'Compacted the conversation before turn {turn}',
      compactAfterToast: 'Compacted the conversation from turn {turn} onward',
      compactToastBody: 'Replaced {items} history items with a summary (~{tokens} tokens).',
      compactToastBodyUnknown: 'Replaced {items} history items with a summary.',
      missingTitle: 'GoofToken UI plugin is missing',
      missingBody: 'Rewind depends on the history service that {plugin} provides. Without it installed and enabled, this plugin cannot run. Install and enable it on the Plugins page, then reload the page.',
      missingCommand: 'dsh plugin add {plugin}',
    }

    /** Shallow observable store for the overlay. */
    function createStore() {
      let state = { open: false, sessionId: null }
      const listeners = new Set()
      const publish = (next) => {
        state = next
        for (const listener of listeners) listener()
      }
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getSnapshot() { return state },
        open(sessionId) { publish({ open: true, sessionId }) },
        close() { publish({ open: false, sessionId: null }) },
      }
    }

    /** Single shared claim so the two history plugins never stack identical reminders. */
    const NOTICE_CLAIM = '__gooftokenMissingUiNotice'

    /** Observable status of the dependency probe: waiting, ready, or missing. */
    function createStatusStore() {
      let status = 'waiting'
      const listeners = new Set()
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getSnapshot() { return status },
        set(next) {
          if (next === status) return
          status = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    const MISSING_STYLE = `
.gw-missing{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:60;max-width:min(560px,calc(100vw - 32px))}
.gw-missing-card{display:flex;flex-direction:column;gap:6px;padding:12px 16px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 8px 28px rgba(0,0,0,.18);color:var(--dsw-alias-label-primary,#111);font:inherit;font-size:13px;line-height:20px}
.gw-missing-title{font-weight:600}
.gw-missing-body{color:var(--dsw-alias-label-secondary,#555)}
.gw-missing-command{align-self:flex-start;padding:2px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;user-select:text}
`

    /** Reminder that names the plugin this half cannot run without. */
    function MissingDependencyNotice(props) {
      const status = React.useSyncExternalStore(props.status.subscribe, props.status.getSnapshot)
      if (status !== 'missing' || !claimMissingNotice('rewind')) return null
      const t = props.t
      return h('div', { className: 'gw-missing' },
        h('style', null, MISSING_STYLE),
        h('div', { className: 'gw-missing-card', role: 'alert' },
          h('div', { className: 'gw-missing-title' }, t('missingTitle')),
          h('div', { className: 'gw-missing-body' }, format(t('missingBody'), { plugin: REQUIRED_PLUGIN })),
          h('code', { className: 'gw-missing-command' }, format(t('missingCommand'), { plugin: REQUIRED_PLUGIN }))))
    }

    /** Claim the reminder; whichever history plugin shows it first owns it. */
    function claimMissingNotice(owner) {
      if (typeof window === 'undefined') return true
      if (window[NOTICE_CLAIM] === undefined) window[NOTICE_CLAIM] = owner
      return window[NOTICE_CLAIM] === owner
    }

    /**
     * Watch the shared service: explain its absence, and keep watching so a
     * provider disabled at runtime is reported too.
     * @param ctx - browser root context.
     * @param status - observable status store.
     */
    function watchDependency(ctx, status) {
      let timer = null
      let misses = 0
      const tick = () => {
        timer = null
        if (ctx.get('gooftokenUi') !== undefined) {
          misses = 0
          status.set('ready')
          timer = setTimeout(tick, REMOVAL_POLL_MS)
          return
        }
        misses += 1
        const current = status.getSnapshot()
        if (current === 'missing') {
          timer = setTimeout(tick, REMOVAL_POLL_MS)
          return
        }
        if (misses >= (current === 'ready' ? 1 : DEPENDENCY_RETRIES)) {
          status.set('missing')
          timer = setTimeout(tick, REMOVAL_POLL_MS)
          return
        }
        timer = setTimeout(tick, DEPENDENCY_RETRY_MS)
      }
      timer = setTimeout(tick, DEPENDENCY_RETRY_MS)
      ctx.effect(() => () => {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
      }, 'rewind: gooftoken-ui watch')
    }

    /** Human-prompt turns of one turn-outline value, oldest first. */
    function normalizeTurns(outline) {
      if (!Array.isArray(outline)) return []
      return outline
        .filter(entry => entry && typeof entry.turn === 'number' && typeof entry.seq === 'number'
          && typeof entry.prompt === 'string' && entry.prompt !== '')
        .map(entry => ({ turn: entry.turn, seq: entry.seq, prompt: entry.prompt }))
    }

    /** Turns opened by this plugin for an internal replay or undo. */
    function internalTurnNumbers(entries) {
      const turns = new Set()
      for (const entry of entries || []) {
        const event = entry && entry.event
        if (!event || event.type !== 'turn/start' || !event.data) continue
        if (event.data.rewindReplay === true && typeof event.data.turn === 'number') turns.add(event.data.turn)
      }
      return turns
    }

    /** Seq of the internal turn opened immediately before a replay head. */
    function replayEnvelopeStart(entries, headSeq) {
      const list = entries || []
      const index = list.findIndex(entry => entry && entry.event && entry.event.seq === headSeq)
      if (index < 2) return undefined
      const step = list[index - 1] && list[index - 1].event
      const turn = list[index - 2] && list[index - 2].event
      if (!step || !turn || step.type !== 'step/start' || turn.type !== 'turn/start') return undefined
      if (!turn.data || turn.data.rewindReplay !== true || typeof turn.seq !== 'number') return undefined
      return turn.seq
    }

    /** Modes the segmented bar can offer, in display order. */
    const FILE_MODES = ['files+conversation', 'files']
    const ALL_MODES = ['files+conversation', 'conversation', 'files', 'compact-after', 'compact-before']

    /** Whether one mode condenses context instead of restoring it. */
    function isCompactMode(mode) {
      return mode === 'compact-before' || mode === 'compact-after'
    }

    /**
     * Modes offered for one turn. File modes need restorable changes; the
     * "compact before" mode needs an earlier turn still on the model surface.
     * A compacted turn is off the surface: files restore in place, while a
     * conversation rewind replays the pre-compaction prefix in this session.
     */
    function availableModes(fileState, oldest, compacted) {
      const candidates = compacted === true
        ? ['files+conversation', 'conversation', 'files']
        : ALL_MODES
      return candidates.filter(mode => {
        if (FILE_MODES.includes(mode)) {
          return fileState === undefined || fileState === 'unknown' || fileState === 'changed'
        }
        if (mode === 'compact-before') return !oldest
        return true
      })
    }

    /** Whether one turn is the oldest turn still on the model surface. */
    function oldestSurfaceTurn(turns, compacted, turn) {
      if (!Array.isArray(turns) || typeof turn !== 'number') return false
      const surface = turns.filter(row => !compacted.has(row.turn))
      return surface.length > 0 && surface[0].turn === turn
    }

    /** Command line the modal submits for one selection. */
    function commandLine(turn, mode) {
      const flag = mode === 'conversation' ? '--conversation'
        : mode === 'files' ? '--files'
          : mode === 'compact-before' ? '--compact-before'
            : mode === 'compact-after' ? '--compact-after'
              : '--files --conversation'
      return '/rewind apply ' + String(turn) + ' ' + flag
    }

    /** Whether the primary button may run. */
    function canApply(state) {
      return Boolean(state) && typeof state.turn === 'number' && !state.busy && typeof state.mode === 'string'
    }

    /** Interpret one Remote command execution for the modal. */
    function interpretExecution(execution) {
      if (!execution || !execution.result) return { ok: false, message: null }
      const result = execution.result
      if (result.kind === 'error') return { ok: false, message: result.text || '' }
      return { ok: true }
    }

    const DOUBLE_ESCAPE_MS = 500

    /** Whether a second Escape arrived inside the double-press window. */
    function isDoubleEscape(lastAt, now) {
      return lastAt > 0 && now >= lastAt && now - lastAt <= DOUBLE_ESCAPE_MS
    }

    /** Interpolate one `{name}` placeholder for the rare message that needs it. */
    function format(text, values) {
      return String(text).replace(/\{([a-zA-Z]+)\}/g, (match, key) => {
        const value = values[key]
        return value === undefined ? match : String(value)
      })
    }

    /** Whether one flag is present in a whitespace-separated argument list. */
    function hasFlag(args, flag) {
      return new RegExp('(?:^|\\s)' + flag + '(?:\\s|$)').test(args)
    }

    /** One settled `/rewind apply` (success or error) that was not a dry run. */
    function applyCommandInfo(run, done) {
      if (!run || run.type !== 'command/run' || !run.data || run.data.name !== 'rewind') return null
      const args = typeof run.data.args === 'string' ? run.data.args.trim() : ''
      const match = /^apply\s+(\d+)(?:\s|$)/.exec(args)
      if (match === null) return null
      if (hasFlag(args, '--dry-run')) return null
      if (!done || done.type !== 'command/done' || !done.data) return null
      const mode = hasFlag(args, '--compact-before') ? 'compact-before'
        : hasFlag(args, '--compact-after') ? 'compact-after'
          : hasFlag(args, '--files') && hasFlag(args, '--conversation') ? 'files+conversation'
            : hasFlag(args, '--conversation') ? 'conversation'
              : hasFlag(args, '--files') ? 'files'
                : 'files+conversation'
      return {
        commandId: String(run.data.commandId),
        turn: Number(match[1]),
        mode,
        done,
        ok: done.data.kind === 'success',
        text: typeof done.data.text === 'string' ? done.data.text : '',
      }
    }

    /** One settled `/rewind undo` (success or error) that was not a dry run. */
    function undoCommandInfo(run, done) {
      if (!run || run.type !== 'command/run' || !run.data || run.data.name !== 'rewind') return null
      const args = typeof run.data.args === 'string' ? run.data.args.trim() : ''
      if (!/^undo(?:\s|$)/.test(args)) return null
      if (hasFlag(args, '--dry-run')) return null
      if (!done || done.type !== 'command/done' || !done.data) return null
      return {
        commandId: String(run.data.commandId),
        done,
        ok: done.data.kind === 'success',
        text: typeof done.data.text === 'string' ? done.data.text : '',
      }
    }

    function commandMaps(entries) {
      const runs = new Map()
      const dones = new Map()
      const markers = []
      for (const entry of entries || []) {
        const event = entry && entry.event
        if (!event || !event.data) continue
        if (event.type === 'command/run') runs.set(String(event.data.commandId), event)
        else if (event.type === 'command/done') dones.set(String(event.data.commandId), event)
        else if (event.type === 'user/message' || event.type === 'developer/message') {
          const op = event.surfaceOp
          const replace = op && typeof op === 'object' && op.op === 'replace'
          const source = event.type === 'user/message'
            ? event.data.source
            : event.data.message && event.data.message.source
          const checkpoint = source && source.kind === 'rewind-checkpoint'
            && (op === 'append' || replace)
          const replay = source && (source.kind === 'rewind-replay' || source.kind === 'rewind-cut')
            && (op === 'append' || replace)
          if (checkpoint || replay) markers.push(event)
        }
      }
      return { runs, dones, markers }
    }

    /** Refused undo records, keyed by session, turn and timestamp. */
    const undoRefusals = new Map()

    /** One refusal key for the undo record the list reported. */
    function undoRefusalKey(sessionId, undo) {
      return undo === undefined || undo === null
        ? ''
        : String(sessionId) + ':' + String(undo.turn) + ':' + String(undo.at)
    }

    /** Localize the concrete host refusal, keeping unknown details verbatim. */
    function undoErrorText(t, text) {
      const value = typeof text === 'string' ? text : ''
      if (/work tree changed after the last rewind/i.test(value)) return t('undoStaleFiles')
      if (/conversation changed after the last rewind/i.test(value)
        || /conversation still has an open turn/i.test(value)) return t('undoStaleConversation')
      if (/no longer available|head is no longer|no longer in the session log/i.test(value)) return t('undoStale')
      if (/Nothing to undo/i.test(value)) return t('undoNone')
      return value
    }

    /**
     * Toast spec for one completed rewind command: the shared UI library owns
     * the markup, timing and placement, so only final localized text is built
     * here.
     * @param rewind - one completed command record.
     * @param t - the rewind dictionary.
     * @param format - placeholder interpolation for the dictionary.
     */
    function noticeOf(rewind, t, format) {
      if (!rewind.ok) {
        const body = typeof rewind.text === 'string' && rewind.text !== '' ? rewind.text : t('failedGeneric')
        return {
          tone: 'error',
          title: t(rewind.kind === 'undo' ? 'undoFailedTitle' : isCompactMode(rewind.mode) ? 'compactFailed' : 'failedGeneric'),
          body: rewind.kind === 'undo' ? undoErrorText(t, body) : body,
          holdMs: 7000,
        }
      }
      if (rewind.kind === 'undo') {
        const body = rewind.files === true && rewind.conversation !== true ? t('undoBodyFiles')
          : rewind.conversation === true && rewind.files !== true ? t('undoBodyConversation')
            : t('undoBody')
        return { tone: 'success', title: t('undoTitle'), body }
      }
      if (isCompactMode(rewind.mode)) {
        return {
          tone: 'success',
          title: format(t(rewind.mode === 'compact-before' ? 'compactBeforeToast' : 'compactAfterToast'), { turn: rewind.turn }),
          body: rewind.tokens !== undefined && rewind.items !== undefined
            ? format(t('compactToastBody'), { items: rewind.items, tokens: rewind.tokens })
            : format(t('compactToastBodyUnknown'), { items: rewind.items === undefined ? '?' : rewind.items }),
        }
      }
      return {
        tone: 'success',
        title: format(t(rewind.conversation ? 'markerTitle' : 'filesToastTitle'), { turn: rewind.turn }),
        body: t(rewind.conversation ? 'markerBody' : 'filesToastBody'),
      }
    }

    /**
     * Whether a completed command left a rewind the toast action can reverse.
     * A compaction or an undo itself is not offered again.
     */
    function shouldOfferUndo(rewind) {
      return Boolean(rewind) && rewind.ok === true && rewind.kind !== 'undo'
        && rewind.changed !== false && !isCompactMode(rewind.mode)
    }

    /**
     * Attach the optional undo action to a notice that can be reversed.
     * @param notice - the completed-command toast spec.
     * @param rewind - the completed command record.
     * @param undoAction - `{ label, onClick }` built by the caller.
     */
    function withUndoAction(notice, rewind, undoAction) {
      if (!shouldOfferUndo(rewind) || undoAction === undefined) return notice
      return { ...notice, actions: [undoAction] }
    }

    /** Whether a rewind result actually changed files or the conversation. */
    function applyChanged(text) {
      let payload
      try { payload = typeof text === 'string' && text !== '' ? JSON.parse(text) : undefined } catch { payload = undefined }
      if (payload === null || typeof payload !== 'object') return undefined
      const files = payload.files !== null && typeof payload.files === 'object' ? payload.files : undefined
      const conversation = payload.conversation !== null && typeof payload.conversation === 'object'
        ? payload.conversation : undefined
      if (files === undefined && conversation === undefined) return undefined
      const restored = files !== undefined
        && (Number(files.restored) > 0 || Number(files.deleted) > 0)
      const rewound = conversation !== undefined
        && (conversation.changed === true || Number(conversation.replaced) > 0)
      return restored || rewound
    }

    /** Settled apply invocations still in the loaded window, for toasts. */
    function completedRewinds(entries) {
      const { runs, dones, markers } = commandMaps(entries)
      const summaries = (entries || []).filter(entry => entry && entry.event && entry.event.type === 'compaction/summary')
      const result = []
      for (const run of runs.values()) {
        const done = dones.get(String(run.data.commandId))
        const undo = undoCommandInfo(run, done)
        if (undo !== null) {
          let payload
          try { payload = undo.text === '' ? undefined : JSON.parse(undo.text) } catch { payload = undefined }
          result.push({
            commandId: undo.commandId,
            kind: 'undo',
            ok: undo.ok,
            text: undo.text,
            turn: payload && typeof payload.turn === 'number' ? payload.turn : undefined,
            files: Boolean(payload && payload.files),
            conversation: Boolean(payload && payload.conversation),
          })
          continue
        }
        const info = applyCommandInfo(run, done)
        if (info === null) continue
        if (isCompactMode(info.mode)) {
          const summary = summaries.find(entry => entry.event.seq > run.seq && entry.event.seq < done.seq)
          const data = summary === undefined ? undefined : summary.event.data
          result.push({
            commandId: info.commandId,
            turn: info.turn,
            mode: info.mode,
            ok: info.ok,
            text: info.text,
            items: data && Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs.length : undefined,
            tokens: data && Number.isSafeInteger(data.shadowedTokenCount) ? data.shadowedTokenCount : undefined,
          })
          continue
        }
        const marker = markers.find(event => event.seq > run.seq && event.seq < done.seq)
        const source = marker === undefined ? undefined : markerSource(marker)
        result.push({
          commandId: info.commandId,
          turn: marker === undefined || source === undefined ? info.turn : Number(source.turn),
          mode: info.mode,
          conversation: marker !== undefined,
          changed: applyChanged(info.text),
          ok: info.ok,
          text: info.text,
        })
      }
      return result
    }

    /**
     * Command rows to hide: every settled `apply`/`undo` (dry runs and
     * compactions included) plus internal JSON list calls. Results and raw
     * JSON never belong in the transcript; compaction pastes its own summary
     * marker and failures show a toast.
     */
    function commandRanges(entries) {
      const list = entries || []
      const runs = new Map()
      const dones = new Map()
      for (const entry of list) {
        const event = entry && entry.event
        if (!event || !event.data) continue
        if (event.type === 'command/run') runs.set(String(event.data.commandId), event)
        else if (event.type === 'command/done') dones.set(String(event.data.commandId), event)
      }
      const ranges = []
      for (const run of runs.values()) {
        const done = dones.get(String(run.data.commandId))
        if (done === undefined || run.data.name !== 'rewind') continue
        const args = typeof run.data.args === 'string' ? run.data.args.trim() : ''
        const hidden = /^(?:apply|undo)(?:\s|$)/.test(args)
          || (/^list(?:\s|$)/.test(args) && hasFlag(args, '--json'))
        if (!hidden) continue
        // The rewind output (replay copies, the restored checkpoint, or the
        // undo copies) sits between the command run and done; the command span
        // must not hide it. Stop before the output head and resume at the
        // envelope's close so only the command chrome and the done row hide.
        const marker = (entries || []).find(entry => {
          const event = entry && entry.event
          if (!event || event.seq <= run.seq || event.seq >= done.seq) return false
          if (event.type !== 'developer/message' && event.type !== 'user/message') return false
          const source = event.type === 'user/message'
            ? event.data && event.data.source
            : event.data && event.data.message && event.data.message.source
          return Boolean(source) && (source.kind === 'rewind-undo'
            || source.kind === 'rewind-replay' || source.kind === 'rewind-cut')
        })
        if (marker !== undefined) {
          ranges.push({ start: run.seq, end: marker.event.seq - 1, kind: 'command' })
          const envelopeTurn = marker.event.data && marker.event.data.turn
          // The envelope may hold one step per copied source turn; only its
          // final close (last step/end plus turn/end and the done row) may
          // hide, never the copies or the intermediate steps.
          let turnClose
          let stepClose
          for (const entry of entries || []) {
            const event = entry && entry.event
            if (!event || !event.data || event.seq <= marker.event.seq || event.seq >= done.seq) continue
            if (envelopeTurn !== undefined && event.data.turn !== envelopeTurn) continue
            if (event.type === 'turn/end') turnClose = event
            else if (event.type === 'step/end' && turnClose === undefined) stepClose = event
          }
          const close = turnClose === undefined ? stepClose : stepClose ?? turnClose
          const limit = close === undefined ? done.seq : close.seq
          // Hide intermediate step boundaries too: they belong to the internal
          // envelope, not to the restored conversation, and leaving them loose
          // renders an empty turn-process row in the default transcript.
          for (let index = 0; index + 1 < (entries || []).length; index += 1) {
            const event = entries[index] && entries[index].event
            const next = entries[index + 1] && entries[index + 1].event
            if (!event || !next || event.seq <= marker.event.seq || event.seq >= limit) continue
            if (event.type !== 'step/end' || next.type !== 'step/start') continue
            if (envelopeTurn !== undefined
              && (event.data.turn !== envelopeTurn || next.data.turn !== envelopeTurn)) continue
            ranges.push({ start: event.seq, end: next.seq, kind: 'command' })
          }
          ranges.push({ start: limit, end: done.seq, kind: 'command' })
          continue
        }
        ranges.push({ start: run.seq, end: done.seq, kind: 'command' })
      }
      return ranges
    }

    /**
     * Every rewind marker still loaded: the turn, its log position, and the
     * target turn start when recorded. Replacement markers came from a normal
     * rewind; append markers came from a pre-compaction replay.
     */
    function rewindMarkers(entries) {
      const markers = []
      for (const entry of entries || []) {
        const event = entry && entry.event
        if (!event || !event.data) continue
        if (event.type !== 'user/message' && event.type !== 'developer/message') continue
        const op = event.surfaceOp
        const append = op === 'append'
        const replace = op && typeof op === 'object' && op.op === 'replace'
        if (!append && !replace) continue
        const source = event.type === 'user/message'
          ? event.data.source
          : event.data.message && event.data.message.source
        if (!source) continue
        if (source.kind === 'rewind-undo') {
          markers.pop()
          continue
        }
        if (source.kind === 'rewind-replay' && event.type === 'user/message') {
          // The first rebuilt message replaced (or appended after) the tail.
        } else if (source.kind === 'rewind-cut' && event.type === 'developer/message') {
          // The fallback cut node.
        } else if (source.kind === 'rewind-checkpoint' && event.type === 'user/message') {
          // A normal in-place rewind marker.
        } else {
          continue
        }
        const turn = Number(source.turn)
        if (!Number.isSafeInteger(turn) || turn < 0) continue
        const cut = Number(source.cut)
        markers.push({
          turn,
          seq: event.seq,
          ...Number.isSafeInteger(cut) && cut >= 0 ? { cut } : {},
        })
      }
      return markers
    }

    /** Whether an earlier rewind already hid this turn's start. */
    function hiddenByRewind(turn, seq, markers) {
      if (!markers || markers.length === 0 || typeof turn !== 'number' || typeof seq !== 'number') return false
      return markers.some(marker => turn >= marker.turn && seq < marker.seq)
    }

    /** Surface ranges a user rewind hid, extended to each hidden turn's log bounds. */
    function markerRanges(entries) {
      const list = entries || []
      const turnStarts = []
      const turnEnds = []
      for (const entry of list) {
        const event = entry && entry.event
        if (!event || !event.data || typeof event.data.turn !== 'number') continue
        if (event.type === 'turn/start') turnStarts.push({ turn: event.data.turn, seq: event.seq })
        else if (event.type === 'turn/end') turnEnds.push({ turn: event.data.turn, seq: event.seq })
      }
      const ranges = []
      const stack = []
      for (const entry of list) {
        const event = entry && entry.event
        if (!event || !event.data) continue
        if (event.type !== 'user/message' && event.type !== 'developer/message') continue
        const op = event.surfaceOp
        const append = op === 'append'
        const replace = op && typeof op === 'object' && op.op === 'replace'
        if (!append && !replace) continue
        const source = event.type === 'user/message'
          ? event.data.source
          : event.data.message && event.data.message.source
        if (!source) continue
        if (source.kind === 'rewind-undo') {
          // Undo unhides the tail its rewind shadowed and hides the rewind output.
          const canceled = stack.pop()
          if (canceled === undefined) continue
          const position = ranges.lastIndexOf(canceled.range)
          if (position >= 0) ranges.splice(position, 1)
          const start = replayEnvelopeStart(list, canceled.seq) ?? canceled.seq
          ranges.push({ start, end: event.seq, kind: 'surface' })
          continue
        }
        if (source.kind === 'rewind-replay' && event.type === 'user/message') {
          // The first rebuilt message replaced (or appended after) the old
          // tail; the appended copies are hidden by their message ids.
          const target = Number(source.turn)
          const start = Number(source.cut)
          if (!Number.isSafeInteger(target) || target < 0
            || !Number.isSafeInteger(start) || start < 0) continue
          const range = { start, end: event.seq, kind: 'surface' }
          ranges.push(range)
          stack.push({ seq: event.seq, range })
          continue
        }
        if (source.kind === 'rewind-cut' && event.type === 'developer/message') {
          // The fallback cut node; copies after it are hidden by message id.
          const target = Number(source.turn)
          const start = Number(source.cut)
          if (!Number.isSafeInteger(target) || target < 0
            || !Number.isSafeInteger(start) || start < 0) continue
          const range = { start, end: event.seq, kind: 'surface' }
          ranges.push(range)
          stack.push({ seq: event.seq, range })
          continue
        }
        if (event.type !== 'user/message' || source.kind !== 'rewind-checkpoint') continue
        const target = Number(source.turn)
        if (!Number.isSafeInteger(target) || target < 0) continue
        let start = Number(source.cut)
        let end = append ? event.seq : Number(op.endSeq)
        if (!Number.isSafeInteger(start) || start < 0) {
          start = replace ? Number(op.startSeq) : event.seq
        }
        if (replace) {
          const opStart = Number(op.startSeq)
          const opEnd = Number(op.endSeq)
          if (!Number.isSafeInteger(opStart) || !Number.isSafeInteger(opEnd) || opStart < 0 || opEnd < opStart) continue
          if (opStart < start) start = opStart
          if (opEnd > end) end = opEnd
        }
        if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end < start) continue
        // Turn-level nodes (process control, footer) start at turn/start, which
        // sits just before the first shadowed surface node; their closing
        // updates land on the turn's turn/end, just after the last one. The
        // target turn's start may be outside the loaded window, so cover every
        // still-loaded start of a hidden turn, not just the target's.
        for (const turnStart of turnStarts) {
          if (turnStart.turn >= target && turnStart.seq < event.seq && turnStart.seq < start) start = turnStart.seq
        }
        for (const turnEnd of turnEnds) {
          if (turnEnd.turn >= target && turnEnd.seq < event.seq && turnEnd.seq > end) end = turnEnd.seq
        }
        ranges.push({ start, end, kind: 'surface' })
        stack.push({ seq: event.seq, range: ranges[ranges.length - 1] })
      }
      return ranges
    }

    /**
     * Plugin-owned compactions still loaded: the checkpoint, its summary
     * facts, and the turn whose start marks the real compaction point.
     * A `/rewind apply <turn> --compact-*` run owns the first summary written
     * between its run and done events, so native compactions keep their own
     * placement.
     */
    function compactionRecords(entries) {
      const list = entries || []
      const runs = new Map()
      const dones = new Map()
      const summaries = []
      const checkpoints = new Map()
      const turnStarts = new Map()
      for (const entry of list) {
        const event = entry && entry.event
        if (!event || !event.data) continue
        if (event.type === 'command/run') {
          runs.set(String(event.data.commandId), event)
        } else if (event.type === 'command/done') {
          dones.set(String(event.data.commandId), event)
        } else if (event.type === 'compaction/summary') {
          summaries.push(event)
        } else if (event.type === 'turn/start') {
          if (typeof event.data.turn === 'number') turnStarts.set(event.data.turn, event.seq)
        } else if (event.type === 'user/message') {
          const op = event.surfaceOp
          const source = event.data.source
          if (!op || typeof op !== 'object' || op.op !== 'replace') continue
          if (!source || source.kind !== 'compact-checkpoint') continue
          checkpoints.set(String(source.compactionId), event)
        }
      }
      const records = []
      for (const run of runs.values()) {
        const info = applyCommandInfo(run, dones.get(String(run.data.commandId)))
        if (info === null || !isCompactMode(info.mode)) continue
        const summary = summaries.find(event => event.seq > run.seq && event.seq < info.done.seq)
        const checkpoint = summary === undefined
          ? undefined
          : checkpoints.get(String((summary.data || {}).compactionId))
        if (summary === undefined || checkpoint === undefined) continue
        const blocks = Array.isArray(summary.data.summary) ? summary.data.summary : []
        const text = blocks.map(block => block && block.type === 'text' && typeof block.text === 'string' ? block.text : '').join('')
        const shadowed = Array.isArray(summary.data.shadowedSeqs) ? summary.data.shadowedSeqs : null
        const direction = info.mode === 'compact-before' ? 'before' : 'after'
        const anchor = turnStarts.get(info.turn)
        records.push({
          compactionId: String(summary.data.compactionId),
          checkpointSeq: checkpoint.seq,
          time: checkpoint.time,
          turn: info.turn,
          direction,
          anchorSeq: anchor === undefined ? checkpoint.seq : anchor,
          hideFrom: direction === 'after' && anchor !== undefined ? anchor : undefined,
          summary: text.trim() === '' ? null : text,
          summaryEventSeq: summary.seq,
          itemCount: shadowed === null ? null : shadowed.length,
          tokenCount: Number.isSafeInteger(summary.data.shadowedTokenCount) && summary.data.shadowedTokenCount >= 0
            ? summary.data.shadowedTokenCount
            : null,
        })
      }
      return records
    }

    /**
     * Log ranges the transcript hides. A rewind hides its old tail; a
     * "compact after" hides the summarized tail too, so the visible
     * conversation ends where the model context now ends. "Compact before"
     * keeps the summarized history above the native marker, as DSH does.
     */
    function rewindRanges(entries) {
      const ranges = [...commandRanges(entries), ...markerRanges(entries)]
      for (const record of compactionRecords(entries)) {
        if (record.hideFrom === undefined) continue
        ranges.push({ start: record.hideFrom, end: record.checkpointSeq - 1, kind: 'surface' })
      }
      return ranges
    }

    /** The producer source of one user or developer surface message. */
    function markerSource(event) {
      if (!event || !event.data) return undefined
      return event.type === 'developer/message'
        ? event.data.message && event.data.message.source
        : event.data.source
    }

    /** Whether one event is a message copied into the surface by a replay. */
    function isReplayCopy(event) {
      if (!event || !event.data) return false
      const id = event.type === 'user/message'
        ? event.data.id
        : event.data.message && event.data.message.id
      return typeof id === 'string' && id.startsWith('rewind-replay-')
    }

    /** Original log seq a replayed message copy was cloned from. */
    function replayOriginOf(event) {
      if (!event || !event.data) return undefined
      const id = event.type === 'user/message'
        ? event.data.id
        : event.data.message && event.data.message.id
      if (typeof id !== 'string') return undefined
      const matched = /^rewind-replay-(\d+)-/.exec(id)
      if (matched === null) return undefined
      const seq = Number(matched[1])
      return Number.isSafeInteger(seq) && seq >= 0 ? seq : undefined
    }

    const CSS = `
.gtr-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.45);background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.45))}
.gtr-dialog{width:min(560px,100%);max-height:min(80vh,720px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.28);overflow:hidden;font:inherit;outline:none}
.gtr-head{padding:16px 18px 10px}
.gtr-title{margin:0;font-size:16px;font-weight:600;line-height:1.4}
.gtr-intro{margin:6px 0 0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#666)}
.gtr-section{padding:8px 18px 0;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#666)}
.gtr-list{flex:1;min-height:120px;overflow:auto;padding:4px 8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-bottom:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.gtr-btn:focus-visible,.gtr-row:focus-visible,.gtr-dialog:focus-visible,.gtr-list:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#1f6feb);outline-offset:2px}
.gtr-row{display:flex;gap:10px;align-items:flex-start;width:100%;padding:9px 10px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.gtr-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.gtr-row[aria-selected="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3,rgba(0,0,0,.2))}
.gtr-badge{flex:none;min-width:44px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#555);font-size:11.5px;line-height:18px;text-align:center}
.gtr-prompt{flex:1;min-width:0;font-size:13px;line-height:1.5;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}
.gtr-empty{padding:28px 16px;text-align:center;font-size:13px;color:var(--dsw-alias-label-tertiary,#666)}
.gtr-options{display:flex;flex-direction:column;gap:8px;padding:12px 18px 4px}
.gtr-modes{display:flex;flex-wrap:wrap;gap:4px;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}
.gtr-mode{flex:1 1 auto;padding:6px 9px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#555);font:inherit;font-size:12.5px;line-height:1.4;white-space:nowrap;cursor:pointer}
.gtr-mode:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.gtr-mode[aria-checked="true"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#111);box-shadow:0 1px 3px rgba(0,0,0,.16)}
.gtr-mode:disabled{opacity:.5;cursor:default}
.gtr-mode:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#1f6feb);outline-offset:1px}
.gtr-note{margin:2px 0 0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#666)}
.gtr-error{margin:6px 18px 0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-state-error-primary,#d33);white-space:pre-wrap}
.gtr-warn{margin:6px 18px 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-label,#a15c00)}
.gtr-foot{display:flex;justify-content:flex-end;gap:8px;padding:14px 18px 16px}
.gtr-btn{padding:7px 14px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14));background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.gtr-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.gtr-btn:disabled{opacity:.5;cursor:default}
.gtr-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#1f6feb);color:var(--dsw-alias-label-primary-foreground,#fff)}
.gtr-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-fill,#1f6feb);filter:brightness(1.06)}
`

    /** Parse the JSON turn list returned by the internal list call. */
    function parseTurnList(result) {
      if (!result || result.ok !== true || result.value === undefined) return null
      const execution = result.value
      if (!execution || !execution.result || execution.result.kind !== 'success') return null
      const text = typeof execution.result.text === 'string' ? execution.result.text : ''
      try {
        const payload = JSON.parse(text)
        if (!payload || !Array.isArray(payload.turns)) return null
        return {
          turns: payload.turns.filter(row => row && typeof row.turn === 'number'),
          undo: payload.undo && typeof payload.undo === 'object' ? payload.undo : undefined,
        }
      } catch {
        return null
      }
    }

    /** Locale key of one mode label. */
    function modeCopyKey(mode) {
      return mode === 'files+conversation' ? 'both'
        : mode === 'conversation' ? 'conversation'
          : mode === 'files' ? 'files'
            : mode === 'compact-before' ? 'compactBefore'
              : 'compactAfter'
    }

    /** One rewind picker rendered inside the shell overlay. */
    function RewindModal(props) {
      const modal = React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
      const t = props.t
      const dialogRef = React.useRef(null)
      const previousFocusRef = React.useRef(null)
      const mountedRef = React.useRef(true)
      const modesRef = React.useRef([])
      const applyRef = React.useRef(null)
      const [turns, setTurns] = React.useState(null)
      const [turn, setTurn] = React.useState(null)
      const [fileStates, setFileStates] = React.useState(new Map())
      const [compactedTurns, setCompactedTurns] = React.useState(new Set())
      const [listPending, setListPending] = React.useState(false)
      const [mode, setMode] = React.useState('files+conversation')
      const [running, setRunning] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [undoBusy, setUndoBusy] = React.useState(false)
      const [undo, setUndo] = React.useState(null)
      const [error, setError] = React.useState(null)

      React.useEffect(() => () => {
        mountedRef.current = false
      }, [])

      React.useEffect(() => {
        if (!modal.open) return undefined
        let rows
        try { rows = props.loadTurns(modal.sessionId) } catch { rows = null }
        setTurns(rows)
        setTurn(rows && rows.length > 0 ? rows[rows.length - 1].turn : null)
        setFileStates(new Map())
        setCompactedTurns(new Set())
        setListPending(true)
        setMode('files+conversation')
        setBusy(false)
        setUndoBusy(false)
        setUndo(null)
        setError(null)
        previousFocusRef.current = document.activeElement
        dialogRef.current?.focus()
        const frame = requestAnimationFrame(() => { dialogRef.current?.focus() })
        return () => {
          cancelAnimationFrame(frame)
          const previous = previousFocusRef.current
          if (previous && typeof previous.focus === 'function') previous.focus()
        }
      }, [modal.open, modal.sessionId])

      // One internal list call supplies authoritative file-change state and
      // compaction flags. It drops turns an earlier rewind hid; compacted
      // turns stay listed because their files can still be restored. Its
      // command row is suppressed in the transcript.
      React.useEffect(() => {
        if (!modal.open) return undefined
        let active = true
        const controller = new AbortController()
        const load = async () => {
          try {
            const result = await props.execute(modal.sessionId, '/rewind list --json --brief', controller.signal)
            if (!active) return
            const parsed = parseTurnList(result)
            if (parsed === null) return
            const rows = parsed.turns
            setUndo(parsed.undo !== undefined && parsed.undo !== null
              && undoRefusals.has(undoRefusalKey(modal.sessionId, parsed.undo)) ? null : (parsed.undo || null))
            const states = new Map()
            const compacted = new Set()
            const visible = new Set()
            for (const row of rows) {
              states.set(row.turn, typeof row.files === 'string' ? row.files : 'unknown')
              if (row.compacted === true) compacted.add(row.turn)
              if (row.hidden !== true) visible.add(row.turn)
            }
            setFileStates(states)
            setCompactedTurns(compacted)
            setTurns(current => current === null
              ? current
              : current.filter(row => visible.has(row.turn)))
          } catch {
            // Keep the projection-derived turn list; file modes stay available.
          } finally {
            if (active) setListPending(false)
          }
        }
        void load()
        return () => {
          active = false
          controller.abort()
        }
      }, [modal.open, modal.sessionId])

      React.useEffect(() => {
        if (!modal.open || turns === null) return
        if (turns.length === 0) {
          if (turn !== null) setTurn(null)
          return
        }
        if (turn === null || !turns.some(row => row.turn === turn)) setTurn(turns[turns.length - 1].turn)
      }, [modal.open, turns, turn])

      const compacted = turn !== null && compactedTurns.has(turn)
      const oldest = oldestSurfaceTurn(turns, compactedTurns, turn)
      const fileState = turn === null ? undefined : fileStates.get(turn)
      const modes = availableModes(fileState, oldest, compacted)
      modesRef.current = modes

      React.useEffect(() => {
        if (!modal.open || turns === null || turn === null) return
        const available = availableModes(
          fileStates.get(turn),
          oldestSurfaceTurn(turns, compactedTurns, turn),
          compactedTurns.has(turn),
        )
        if (available.length > 0 && !available.includes(mode)) setMode(available[0])
      }, [modal.open, turns, turn, fileStates, compactedTurns, mode])

      React.useEffect(() => {
        if (!modal.open) return undefined
        const sync = () => { if (mountedRef.current) setRunning(props.isRunning(modal.sessionId)) }
        sync()
        return props.subscribeRunning(modal.sessionId, sync)
      }, [modal.open, modal.sessionId])

      React.useEffect(() => {
        if (!modal.open || turn === null) return
        const row = document.getElementById('gtr-turn-' + String(turn))
        if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
      }, [modal.open, turn])

      const close = () => {
        // A pending request keeps running in the background; its command row
        // in the transcript reports the outcome. Never abort a file restore
        // halfway just because the picker was dismissed.
        props.store.close()
      }

      const apply = async () => {
        if (!canApply({ turn, mode: modes.includes(mode) ? mode : null, busy: busy || undoBusy || running })) return
        if (props.isRunning(modal.sessionId)) {
          setRunning(true)
          return
        }
        const controller = new AbortController()
        setBusy(true)
        setError(null)
        try {
          const result = await props.execute(modal.sessionId, commandLine(turn, mode) + ' --json', controller.signal)
          if (!mountedRef.current) return
          if (!result || result.ok !== true) {
            const detail = (result && result.error && result.error.message)
              || (result && result.error ? String(result.error) : 'unknown')
            setError(format(t('requestFailed'), { message: detail }))
            return
          }
          if (result.value === undefined) {
            setError(t('notRegistered'))
            return
          }
          const outcome = interpretExecution(result.value)
          if (!outcome.ok) {
            setError(outcome.message ? format(t('failed'), { message: outcome.message }) : t('failedGeneric'))
            return
          }
          let prompt
          const value = result.value
          const text = value && value.result && typeof value.result.text === 'string' ? value.result.text : ''
          if (text !== '') {
            try {
              const payload = JSON.parse(text)
              if (payload && typeof payload.prompt === 'string') prompt = payload.prompt
            } catch {
              // A non-JSON success result leaves the composer untouched.
            }
          }
          props.store.close()
          if (prompt) props.restorePrompt(modal.sessionId, prompt)
        } catch (failure) {
          if (!mountedRef.current) return
          setError(format(t('requestFailed'), { message: failure && failure.message ? failure.message : String(failure) }))
        } finally {
          if (mountedRef.current) setBusy(false)
        }
      }

      applyRef.current = apply

      const undoLast = async () => {
        if (busy || undoBusy || running || !undo || undo.available !== true) return
        if (props.isRunning(modal.sessionId)) {
          setRunning(true)
          return
        }
        const controller = new AbortController()
        setUndoBusy(true)
        setError(null)
        try {
          const result = await props.execute(modal.sessionId, '/rewind undo --json', controller.signal)
          if (!mountedRef.current) return
          if (!result || result.ok !== true) {
            const detail = (result && result.error && result.error.message)
              || (result && result.error ? String(result.error) : 'unknown')
            setError(format(t('requestFailed'), { message: detail }))
            return
          }
          if (result.value === undefined) {
            setError(t('notRegistered'))
            return
          }
          const outcome = interpretExecution(result.value)
          if (!outcome.ok) {
            if (undo !== null && undo !== undefined) undoRefusals.set(undoRefusalKey(modal.sessionId, undo), true)
            setUndo(null)
            setError(outcome.message ? format(t('undoFailed'), { message: undoErrorText(t, outcome.message) }) : t('failedGeneric'))
            return
          }
          props.store.close()
        } catch (failure) {
          if (!mountedRef.current) return
          setError(format(t('requestFailed'), { message: failure && failure.message ? failure.message : String(failure) }))
        } finally {
          if (mountedRef.current) setUndoBusy(false)
        }
      }

      const moveMode = (delta) => {
        setMode(current => {
          const list = modesRef.current
          if (list.length === 0) return current
          const index = Math.max(0, list.indexOf(current))
          return list[(index + delta + list.length) % list.length]
        })
      }

      const moveTurn = (delta) => {
        if (!turns || turns.length === 0) return
        const index = Math.max(0, turns.findIndex(row => row.turn === turn))
        const next = (index + delta + turns.length) % turns.length
        setTurn(turns[next].turn)
      }

      const handleKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          close()
          return
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          if (busy || undoBusy || running || modesRef.current.length === 0) return
          event.preventDefault()
          moveMode(event.key === 'ArrowLeft' ? -1 : 1)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!turns || turns.length === 0) return
          event.preventDefault()
          moveTurn(event.key === 'ArrowDown' ? 1 : -1)
          return
        }
        if (event.key === 'Enter') {
          const tag = event.target && event.target.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || tag === 'SELECT') return
          event.preventDefault()
          dialogRef.current?.focus()
          void applyRef.current?.()
        }
      }

      const onKeyDown = (event) => {
        if (event.key === 'Tab') {
          const dialog = dialogRef.current
          if (!dialog) return
          const focusable = Array.from(dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),[tabindex]:not([tabindex="-1"])'))
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && (document.activeElement === dialog || document.activeElement === first)) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
          return
        }
        handleKey(event)
      }

      React.useEffect(() => {
        if (!modal.open) return undefined
        const handler = (event) => {
          const dialog = dialogRef.current
          if (dialog !== null && dialog.contains(event.target)) return
          handleKey(event)
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight'
            || event.key === 'ArrowDown' || event.key === 'ArrowUp') dialog?.focus()
        }
        document.addEventListener('keydown', handler, true)
        return () => document.removeEventListener('keydown', handler, true)
      }, [modal.open, modal.sessionId, turns, turn, busy, undoBusy, running])

      if (!modal.open) return null

      const rows = (turns || []).map(row => h('button', {
        key: row.turn,
        id: 'gtr-turn-' + String(row.turn),
        type: 'button',
        role: 'option',
        tabIndex: -1,
        'aria-selected': row.turn === turn ? 'true' : 'false',
        className: 'gtr-row',
        onClick: () => { setTurn(row.turn) },
      },
      h('span', { className: 'gtr-badge' }, '#' + String(row.turn)),
      h('span', { className: 'gtr-prompt' }, row.prompt)))

      const listContent = turns === null
        ? h('div', { className: 'gtr-empty' }, t('listUnavailable'))
        : rows.length === 0 ? h('div', { className: 'gtr-empty' }, t('empty')) : rows

      const modeButtons = modes.map(id => h('button', {
        key: id,
        type: 'button',
        role: 'radio',
        'aria-checked': id === mode ? 'true' : 'false',
        className: 'gtr-mode',
        disabled: busy || running,
        onClick: () => { setMode(id) },
      }, t(modeCopyKey(id))))

      const compact = isCompactMode(mode)
      const replay = compacted && (mode === 'conversation' || mode === 'files+conversation')
      const undoAvailable = Boolean(undo && undo.available === true)
      const notes = []
      if (compact) {
        notes.push(t(mode === 'compact-before' ? 'compactBeforeHint' : 'compactAfterHint'))
        notes.push(t('keepRunning'))
        notes.push(t('compactCacheHint'))
      } else if (replay) {
        notes.push(t('replayHint'))
        if (mode !== 'conversation') {
          notes.push(t('filesHint'))
          notes.push(t('restoreWriters'))
        }
        notes.push(t('keepRunning'))
        notes.push(t('replayCacheHint'))
      } else {
        notes.push(t(mode === 'conversation' ? 'conversationHint' : 'filesHint'))
        notes.push(t('keepRunning'))
        if (mode !== 'conversation') notes.push(t('restoreWriters'))
        notes.push(t('cacheHint'))
      }
      if (fileState === 'none' || fileState === 'missing' || fileState === 'unavailable') notes.push(t('filesHidden'))
      else if (listPending) notes.push(t('filesDetecting'))
      if (compacted && !replay) notes.push(t('compactedHint'))
      if (undoAvailable) notes.push(t('undoHint'))

      return h('div', {
        className: 'gtr-backdrop',
        onMouseDown: event => { if (event.target === event.currentTarget) close() },
      },
      h('div', {
        ref: dialogRef,
        className: 'gtr-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'gtr-rewind-title',
        'aria-busy': busy || undoBusy ? 'true' : undefined,
        tabIndex: -1,
        onKeyDown,
      },
      h('style', null, CSS),
      h('div', { className: 'gtr-head' },
        h('h2', { id: 'gtr-rewind-title', className: 'gtr-title' }, t('title')),
        h('p', { className: 'gtr-intro' }, t('intro'))),
      h('p', { className: 'gtr-section' }, t('checkpoints')),
      h('div', {
        className: 'gtr-list',
        role: 'listbox',
        tabIndex: 0,
        'aria-label': t('select'),
        'aria-activedescendant': turn === null ? undefined : 'gtr-turn-' + String(turn),
      }, listContent),
      h('div', { className: 'gtr-options' },
        h('div', { className: 'gtr-modes', role: 'radiogroup', 'aria-label': t('modeLabel') }, modeButtons),
        notes.map((note, index) => h('p', { key: index, className: 'gtr-note' }, note))),
      running ? h('p', { className: 'gtr-warn', role: 'status' }, t('busyRunning')) : null,
      error === null ? null : h('p', { className: 'gtr-error', role: 'alert' }, error),
      h('div', { className: 'gtr-foot' },
        undoAvailable ? h('button', {
          type: 'button',
          className: 'gtr-btn',
          style: { marginRight: 'auto' },
          title: t('undoHint'),
          disabled: busy || undoBusy || running,
          onClick: () => { void undoLast() },
        }, undoBusy ? t('undoing') : t('undo')) : null,
        h('button', { type: 'button', className: 'gtr-btn', onClick: close }, t('cancel')),
        h('button', {
          type: 'button',
          className: 'gtr-btn gtr-primary',
          disabled: !canApply({ turn, mode: modes.includes(mode) ? mode : null, busy: busy || undoBusy || running }),
          onClick: () => { void apply() },
        }, busy ? t(compact ? 'compacting' : 'applying') : t(compact ? 'compact' : 'apply')))))
    }

    /**
     * Semantic history effects of one loaded window. gooftokenUi.history adapts
     * these to native claims: it owns event-type rules, mirror arbitration,
     * compaction cards and the turn rail.
     * @param entries - loaded Session entries in ascending log order.
     */
    function rewindEffects(entries) {
      const hideRanges = rewindRanges(entries).map(range => ({
        start: range.start,
        end: range.end,
        surface: range.kind === 'surface',
      }))
      const mirrors = []
      for (const entry of entries || []) {
        const event = entry && entry.event
        if (!isReplayCopy(event)) continue
        const originalSeq = replayOriginOf(event)
        if (typeof originalSeq !== 'number') continue
        mirrors.push({ copySeq: event.seq, originalSeq })
      }
      const markers = compactionRecords(entries).map(record => ({
        id: record.compactionId,
        checkpointSeq: record.checkpointSeq,
        anchorSeq: record.anchorSeq,
      }))
      return { hideRanges, mirrors, markers }
    }

    /** Stable signature of one window's effects, so redundant submits are skipped. */
    function effectsSignatureOf(effects) {
      return [
        effects.hideRanges.map(range => String(range.start) + ':' + String(range.end) + (range.surface ? ':surface' : ':log')).join(','),
        effects.markers.map(marker => String(marker.checkpointSeq) + '>' + String(marker.anchorSeq)).join(','),
        effects.mirrors.map(mirror => String(mirror.copySeq) + '>' + String(mirror.originalSeq)).join(','),
      ].join('|')
    }

    /** Service dependencies of the browser half; gooftokenUi is resolved after boot. */
    const inject = ['slots', 'commandUi', 'remote', 'remote.commands', 'sessions', 'uiConversation', 'conversation', 'locale']

    /**
     * Register the dictionary, then the feature once the shared history service
     * exists; without it, explain the gap instead of staying silently inert.
     * @param ctx - browser root context.
     */
    function apply(ctx) {
      const store = createStore()
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'rewind: dictionaries')
      const t = ctx.locale.bind(NS)
      const status = createStatusStore()
      // Inspectable from the page console: undefined means this build is stale.
      if (typeof window !== 'undefined') {
        const watches = window.__gooftokenUiWatch ??= {}
        watches.rewind = status
      }
      // A child fiber owns everything that needs the service, so a provider
      // removed at runtime unloads the feature and a restored one reloads it.
      ctx.inject(['gooftokenUi'], (scope) => {
        status.set('ready')
        registerFeature(scope, scope.get('gooftokenUi'), store, t)
      })
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'rewind.missing-dependency',
        locale: NS,
        inject: () => ({ status }),
      }, MissingDependencyNotice))
      watchDependency(ctx, status)
    }

    /** Register the `/rewind` decoration, the transcript listener, and the modal. */
    function registerFeature(ctx, ui, store, t) {
      ctx.effect(() => ctx.commandUi.decorate({
        name: 'rewind',
        available: () => true,
        ui: {
          kind: 'action',
          run: session => { store.open(session.sessionId) },
        },
      }), 'rewind: decoration')

      const loadTurns = (sessionId) => {
        const binding = ctx.sessions.binding(sessionId)
        if (!binding || !binding.session || !binding.session.projections) return null
        const outline = binding.session.projections.faceOf(TURNS).getSnapshot()
        const entries = binding.eventSource ? binding.eventSource.getSnapshot().entries : []
        const markers = rewindMarkers(entries)
        const internal = internalTurnNumbers(entries)
        return normalizeTurns(outline)
          .filter(row => !internal.has(row.turn))
          .filter(row => !hiddenByRewind(row.turn, row.seq, markers))
      }

      const isRunning = (sessionId) => {
        const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
        return Boolean(summary && summary.running)
      }

      const subscribeRunning = (sessionId, listener) =>
        ctx.sessions.list.subscribe(() => { listener(isRunning(sessionId)) })

      const execute = (sessionId, line, signal) => ctx.remote.commands.execute(sessionId, line, [], signal)

      /**
       * Reverse the rewind offered by a toast action. A handler that actually
       * runs logs its own `command/done`, so the undo toast appears through the
       * window listener; only a dispatch failure is reported here.
       */
      const undoFromToast = (sessionId) => {
        const controller = new AbortController()
        const fail = (message) => {
          ui.toast.show({
            tone: 'error',
            title: t('undoFailedTitle'),
            body: format(t('undoFailed'), { message }),
            holdMs: 7000,
          })
        }
        execute(sessionId, '/rewind undo --json', controller.signal).then(result => {
          if (result !== null && result !== undefined && result.ok === true && result.value !== undefined) return
          const detail = result !== null && result !== undefined && result.error !== undefined
            ? (result.error.message ? String(result.error.message) : String(result.error))
            : 'unknown'
          fail(detail)
        }, error => {
          fail(error !== null && error !== undefined && error.message ? String(error.message) : String(error))
        })
      }

      /** Put the target turn's original prompt back into the composer. */
      const restorePrompt = (sessionId, prompt) => {
        if (typeof prompt !== 'string' || prompt === '') return
        const binding = ctx.sessions.binding(sessionId)
        if (!binding) return
        try {
          ctx.conversation.input.requestDraftInitialization(binding, {
            prompt,
            whenDraftExists: 'replace',
          })
        } catch {
          // The composer may be unmounted; the host state is still correct.
        }
      }

      let lastEscape = 0
      const activeSessionId = () => {
        const snapshot = ctx.sessions.list.getSnapshot()
        const session = Object.values(snapshot.byId).find(candidate => candidate
          && candidate.retainedBy && (candidate.retainedBy.mainView ?? 0) > 0
          && candidate.origin !== 'subagent')
        return session === undefined ? undefined : session.id
      }
      const onDoubleEscape = (event) => {
        if (event.key !== 'Escape' || event.repeat || event.isComposing
          || event.altKey || event.ctrlKey || event.metaKey) return
        if (store.getSnapshot().open) {
          lastEscape = 0
          return
        }
        const now = Date.now()
        if (!isDoubleEscape(lastEscape, now)) {
          lastEscape = now
          return
        }
        lastEscape = 0
        const sessionId = activeSessionId()
        if (sessionId === undefined) return
        event.preventDefault()
        event.stopPropagation()
        store.open(sessionId)
      }
      if (typeof document !== 'undefined') {
        document.addEventListener('keydown', onDoubleEscape, true)
        ctx.effect(() => () => document.removeEventListener('keydown', onDoubleEscape, true), 'rewind: double escape')
      }

      // The host already truncated the model surface. To truncate the visible
      // transcript too, submit the semantic effects of every loaded window
      // (hidden spans, replay copies, plugin compaction markers) and let the
      // shared gooftokenUi.history service own the native claims and rail.
      const submitted = new Set()
      const notifiedCommands = new Set()
      const tracked = new Map()
      let listDispose = null
      let disposed = false

      /** Replace this Session's effects; undefined clears them. */
      const submitEffects = (sessionId, effects) => {
        if (effects === undefined) {
          if (!submitted.delete(sessionId)) return
        } else {
          submitted.add(sessionId)
        }
        ui.history.setEffects('rewind', sessionId, effects)
      }
      const syncBinding = (sessionId) => {
        const binding = ctx.sessions.binding(sessionId)
        if (!binding || !binding.eventSource) {
          const stale = tracked.get(sessionId)
          if (stale !== undefined) {
            stale.unsubscribe()
            tracked.delete(sessionId)
          }
          submitEffects(sessionId, undefined)
          return
        }
        const existing = tracked.get(sessionId)
        if (existing !== undefined && existing.binding === binding) return
        if (existing !== undefined) existing.unsubscribe()
        const record = { binding, signal: '', initialized: false, unsubscribe: () => {} }
        tracked.set(sessionId, record)
        const applyWindow = () => {
          const window = binding.eventSource.getSnapshot()
          const entries = window.entries || []
          const change = window.change
          const initial = !record.initialized
          let fresh = entries
          if (!initial && change.kind === 'append') fresh = change.entries
          else if (!initial && change.kind === 'prepend') fresh = change.entries
          else if (!initial && change.kind === 'settle-assistant') fresh = change.entry === undefined ? [] : [change.entry]
          const structural = initial || fresh.some(entry => {
            const event = entry && entry.event
            return Boolean(event) && (event.type === 'command/run' || event.type === 'command/done'
              || event.type === 'turn/start' || isReplayCopy(event)
              || (event.type === 'user/message' && event.surfaceOp))
          })
          const liveDone = !initial && change.kind === 'append'
            && fresh.some(entry => Boolean(entry && entry.event) && entry.event.type === 'command/done')
          if (structural) {
            const effects = rewindEffects(entries)
            const signal = effectsSignatureOf(effects)
            if (signal !== record.signal) {
              record.signal = signal
              const empty = effects.hideRanges.length === 0
                && effects.mirrors.length === 0 && effects.markers.length === 0
              submitEffects(sessionId, empty ? undefined : effects)
            }
            for (const rewind of completedRewinds(entries)) {
              const key = String(sessionId) + ':' + rewind.commandId
              if (notifiedCommands.has(key)) continue
              notifiedCommands.add(key)
              if (liveDone) {
                ui.toast.show(withUndoAction(noticeOf(rewind, t, format), rewind, {
                  label: t('undoAction'),
                  onClick: () => { undoFromToast(sessionId) },
                }))
              }
            }
          }
          record.initialized = true
        }
        record.unsubscribe = binding.eventSource.subscribe(applyWindow)
        applyWindow()
      }
      let retryTimer = null
      let retries = 0
      const syncAll = () => {
        const snapshot = ctx.sessions.list.getSnapshot()
        let missing = false
        for (const sessionId of Object.keys(snapshot.byId)) {
          const summary = snapshot.byId[sessionId]
          const retained = Boolean(summary && summary.retainedBy
            && Object.values(summary.retainedBy).some(count => count > 0))
          syncBinding(sessionId)
          if (retained && !tracked.has(sessionId)) missing = true
        }
        if (!missing) { retries = 0; return }
        if (retryTimer !== null || disposed || retries >= 20) return
        retries += 1
        retryTimer = setTimeout(() => { retryTimer = null; syncAll() }, 300)
      }
      listDispose = ctx.sessions.list.subscribe(syncAll)
      syncAll()
      ctx.effect(() => () => {
        disposed = true
        if (retryTimer !== null) clearTimeout(retryTimer)
        // The provider may already be gone when this fiber unloads; there is
        // no claim to clear in that case.
        if (ctx.get('gooftokenUi') !== undefined) {
          for (const sessionId of [...submitted]) submitEffects(sessionId, undefined)
        }
        if (listDispose !== null) listDispose()
        for (const record of tracked.values()) record.unsubscribe()
        tracked.clear()
      }, 'rewind: transcript')

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'rewind.modal',
        locale: NS,
        inject: () => ({ store, loadTurns, isRunning, subscribeRunning, execute, restorePrompt }),
      }, RewindModal))
    }

    return {
      inject,
      apply,
      __test: {
        createStore, normalizeTurns, commandLine, canApply, interpretExecution, format, noticeOf, shouldOfferUndo, withUndoAction,
        rewindRanges, markerRanges, rewindMarkers, hiddenByRewind, rewindEffects,
        completedRewinds, isDoubleEscape, availableModes, oldestSurfaceTurn,
        isCompactMode, isReplayCopy, replayOriginOf, parseTurnList, hasFlag, modeCopyKey,
        undoCommandInfo, applyChanged, undoErrorText, internalTurnNumbers, replayEnvelopeStart, compactionRecords, commandRanges,
        MissingDependencyNotice, createStatusStore, watchDependency, REQUIRED_PLUGIN,
      },
    }
  },
})
