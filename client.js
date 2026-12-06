window.__ModuleLoader__.load({
  id: '@gooftoken/dsh-rewind',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'rewind'
    const TURNS = 'turnOutline'

    const zh = {
      title: '回退',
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
      filesHint: '恢复该轮开始时的整棵 Git 工作树；此后经 shell 或手动产生的改动也会一并还原，.gitignore 忽略的文件除外。',
      conversationHint: '在当前会话内收缩模型上下文；历史仍保留在日志与转录中。',
      compactBeforeHint: '把该轮之前的对话压成摘要；该轮及之后的原文保留。',
      compactAfterHint: '把该轮及之后的对话压成摘要；之前的原文保留。',
      cacheHint: 'Prompt 缓存不受影响：既有请求前缀不会被重写；回退只追加一个不产生模型消息的切点。',
      compactCacheHint: '压缩会改写被替换的那段上下文，后续请求需要重建这段缓存；后台任务不受影响。',
      keepRunning: '后台任务、子代理和进程不会被取消；它们仍在原会话继续运行。',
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
      undoFailed: '撤销失败：{message}',
      undoFailedTitle: '撤销失败',
      compact: '压缩',
      compacting: '正在压缩…',
      notRegistered: '宿主端未注册 /rewind：请确认 rewind 插件已启用。',
      requestFailed: '请求失败：{message}',
      failed: '回退失败：{message}',
      compactFailed: '压缩失败',
      failedGeneric: '回退失败。',
      filesHidden: '该轮没有可恢复的文件变更，已隐藏文件选项。',
      compactedHint: '该轮已被压缩；文件可原地恢复，对话回退会在当前会话重放压缩前的历史。',
      replayHint: '回退会在当前会话里重放压缩前的历史（不新建会话）；后台任务不受影响。',
      replayCacheHint: '重放会改写该段上下文，后续请求需要重建这段缓存。',
      filesDetecting: '正在检查该轮的文件变更…',
      select: '选择要回退到的轮次',
      markerTitle: '已回退到第 {turn} 轮之前',
      markerBody: '该轮及之后的消息已从转录和模型上下文中隐藏；后台任务仍在原会话继续运行。',
      filesToastTitle: '已恢复第 {turn} 轮的文件',
      filesToastBody: '工作树已恢复到该轮开始时的状态；对话未变。',
      compactBeforeToast: '已压缩第 {turn} 轮之前的对话',
      compactAfterToast: '已压缩第 {turn} 轮及之后的对话',
      compactToastBody: '已用摘要替换 {items} 项历史（约 {tokens} tokens）。',
      compactToastBodyUnknown: '已用摘要替换 {items} 项历史。',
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
      undoFailed: 'Undo failed: {message}',
      undoFailedTitle: 'Undo failed',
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

    /** Human-prompt turns of one turn-outline value, newest first. */
    function normalizeTurns(outline) {
      if (!Array.isArray(outline)) return []
      return outline
        .filter(entry => entry && typeof entry.turn === 'number' && typeof entry.seq === 'number'
          && typeof entry.prompt === 'string' && entry.prompt !== '')
        .map(entry => ({ turn: entry.turn, seq: entry.seq, prompt: entry.prompt }))
        .reverse()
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
      return surface.length > 0 && surface[surface.length - 1].turn === turn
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
        if (hidden) ranges.push({ start: run.seq, end: done.seq, kind: 'command' })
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

    /** Whether one event is a compaction lifecycle record or its checkpoint. */
    function isCompactionRecord(event) {
      if (!event) return false
      if (typeof event.type === 'string' && event.type.indexOf('compaction/') === 0) return true
      return event.type === 'user/message' && Boolean(event.data) && Boolean(event.data.source)
        && event.data.source.kind === 'compact-checkpoint'
    }

    /** Whether one log position falls inside a hidden range, optionally of one kind. */
    function insideRanges(ranges, seq, kind) {
      if (typeof seq !== 'number' || !ranges) return false
      for (const range of ranges) {
        if (kind !== undefined && range.kind !== kind) continue
        if (seq >= range.start && seq <= range.end) return true
      }
      return false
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

    /** Question replies are exclusively claimed by the host's questions UI. */
    function isQuestionReply(event) {
      if (!event || event.type !== 'user/message' || !event.data) return false
      if (!event.data.source || event.data.source.kind !== 'user-question-reply') return false
      // Replay copies reuse the source kind; their fresh ids distinguish them.
      const id = event.data.id
      return typeof id !== 'string' || !id.startsWith('rewind-replay-')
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
        let rows = null
        try { rows = props.loadTurns(modal.sessionId) } catch { rows = null }
        setTurns(rows)
        setTurn(rows && rows.length > 0 ? rows[0].turn : null)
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
            setUndo(parsed.undo || null)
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
        if (turn === null || !turns.some(row => row.turn === turn)) setTurn(turns[0].turn)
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
            setError(outcome.message ? format(t('undoFailed'), { message: outcome.message }) : t('failedGeneric'))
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
     * Chat-target suppression Definition: it exclusively claims every log
     * position a rewind hid, so the built-in message/tool/turn Definitions
     * never render those events. Own contexts publish no view node.
     */
    function suppressionDefinitionOf(state, target = 'chat') {
      return {
        kind: 'rewind-hidden-' + target,
        target,
        match(event) {
          // Replayed copies are model-only; hide them wherever they land.
          if (isReplayCopy(event)) return { id: 'rewind-replay:' + String(event.seq), role: 'start', exclusive: true }
          const sessionId = state.eventSessions.get(event)
          if (sessionId === undefined) return null
          const ranges = state.rangesBySession.get(sessionId)
          if (!ranges || ranges.length === 0) return null
          if (!insideRanges(ranges, event.seq)) return null
          // A failed compaction's command row is hidden, but its lifecycle
          // records stay visible unless a rewind surface range replaced them.
          if (isCompactionRecord(event) && !insideRanges(ranges, event.seq, 'surface')) return null
          if (isQuestionReply(event)) return null
          return { id: 'rewind-hidden:' + String(event.seq), role: 'start', exclusive: true }
        },
        start: () => ({}),
        update: context => context.state,
        buildViewNode: () => null,
      }
    }

    /**
     * Chat marker Definition for a plugin compaction: DSH's own "context
     * compacted" row, anchored where the summary replaced history instead of
     * at the end of the log, and carrying the same summary payload the native
     * card expands. Suppression keeps claiming the command row.
     */
    function compactionNodeDefinitionOf(state) {
      const recordOf = (event) => {
        if (!event || typeof event.seq !== 'number') return undefined
        const sessionId = state.eventSessions.get(event)
        if (sessionId === undefined) return undefined
        const records = state.compactions.get(sessionId)
        return records === undefined ? undefined : records.get(event.seq)
      }
      return {
        kind: 'rewind-compaction-marker',
        target: 'chat',
        match(event) {
          if (!event || event.type !== 'user/message' || !event.data || !event.data.source) return null
          if (event.data.source.kind !== 'compact-checkpoint') return null
          const sessionId = state.eventSessions.get(event)
          if (sessionId === undefined) return null
          const ranges = state.rangesBySession.get(sessionId)
          // A later rewind already hid this checkpoint; suppression claims it.
          if (ranges && insideRanges(ranges, event.seq, 'surface')) return null
          const record = recordOf(event)
          if (record === undefined) return null
          return { id: String(record.compactionId), role: 'start', exclusive: true }
        },
        start: (_context, match) => recordOf(match.event),
        update: context => context.state,
        buildViewNode(context) {
          const record = context.state ?? (context.start === undefined ? undefined : recordOf(context.start.event))
          if (record === undefined) return null
          return {
            key: context.key,
            kind: 'compaction',
            id: context.id,
            target: 'chat',
            anchorSeq: record.anchorSeq,
            location: { kind: 'session' },
            visibility: 'visible',
            data: {
              kind: 'compaction',
              seq: record.checkpointSeq,
              time: record.time,
              summary: record.summary,
              summaryEventSeq: record.summaryEventSeq,
              shadowedItemCount: record.itemCount,
              shadowedTokenCount: record.tokenCount,
            },
          }
        },
      }
    }

    /** One-shot notice above the composer; auto-dismissed. */
    function createToastStore() {
      let current = null
      let seq = 0
      let timer = null
      const listeners = new Set()
      const publish = () => { for (const listener of listeners) listener() }
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getSnapshot: () => current,
        show(next, ms = 4500) {
          if (timer !== null) clearTimeout(timer)
          current = { ...next, id: ++seq }
          publish()
          timer = setTimeout(() => {
            timer = null
            current = null
            publish()
          }, ms)
        },
        dispose() {
          if (timer !== null) clearTimeout(timer)
          timer = null
          listeners.clear()
        },
      }
    }

    /** Transient rewind confirmation styled like the former marker card. */
    function RewindToast(props) {
      const toast = React.useSyncExternalStore(props.toasts.subscribe, props.toasts.getSnapshot)
      if (toast === null) return null
      const t = props.t
      const error = toast.kind === 'error'
      const conversation = toast.kind === 'conversation'
      const compact = toast.kind === 'compact'
      const undoToast = toast.kind === 'undo'
      const icon = h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
        style: { flex: 'none', marginTop: '1px' },
      },
      h('path', { d: 'M4 12a8 8 0 1 0 2.3-5.6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }),
      h('path', { d: 'M4 4v4h4', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }))
      const title = error
        ? t(toast.action === 'undo' ? 'undoFailedTitle' : toast.action === 'compact' ? 'compactFailed' : 'failedGeneric')
        : undoToast
          ? t('undoTitle')
          : compact
            ? format(t(toast.mode === 'compact-before' ? 'compactBeforeToast' : 'compactAfterToast'), { turn: toast.turn })
            : format(t(conversation ? 'markerTitle' : 'filesToastTitle'), { turn: toast.turn })
      const bodyText = error
        ? (toast.text || t('failedGeneric'))
        : undoToast
          ? t('undoBody')
          : compact
            ? (toast.tokens !== undefined && toast.items !== undefined
              ? format(t('compactToastBody'), { items: toast.items, tokens: toast.tokens })
              : format(t('compactToastBodyUnknown'), { items: toast.items === undefined ? '?' : toast.items }))
            : t(conversation ? 'markerBody' : 'filesToastBody')
      const body = h('div', null,
        h('div', {
          style: {
            fontWeight: 600,
            color: error ? 'var(--dsw-alias-state-error-primary, #d33)' : 'var(--dsw-alias-label-primary, #111)',
          },
        }, title),
        h('div', null, bodyText))
      return h('div', {
        style: {
          position: 'fixed', left: '50%', bottom: '96px', transform: 'translateX(-50%)', zIndex: 80,
          width: 'min(560px, calc(100vw - 32px))', pointerEvents: 'none',
        },
      },
      h('div', {
        role: 'status',
        'aria-live': 'polite',
        style: {
          display: 'flex', gap: '10px', alignItems: 'flex-start', padding: '10px 14px',
          border: '1px dashed var(--dsw-alias-border-l3, rgba(0,0,0,.2))', borderRadius: '10px',
          background: 'var(--dsw-alias-bg-layer-1, #fff)', color: 'var(--dsw-alias-label-secondary, #555)',
          fontSize: '12.5px', lineHeight: 1.55, boxShadow: '0 8px 24px rgba(0,0,0,.14)',
        },
      }, icon, body))
    }

    /** Service dependencies of the browser half. */
    const inject = ['slots', 'commandUi', 'remote', 'remote.commands', 'sessions', 'uiConversation', 'conversation', 'locale']

    /** Register the locale dictionary, the `/rewind` decoration, and the modal. */
    function apply(ctx) {
      const store = createStore()
      const toasts = createToastStore()
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'rewind: dictionaries')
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
      // transcript too, exclusive Chat claims suppress every log position a
      // rewind hid; re-registering the Definition rebuilds loaded sessions.
      const hidden = { eventSessions: new WeakMap(), rangesBySession: new Map(), compactions: new Map() }
      const suppressions = ['chat', 'trajectory'].map(target => suppressionDefinitionOf(hidden, target))
      const compactionMarker = compactionNodeDefinitionOf(hidden)
      const notifiedCommands = new Set()
      const tracked = new Map()
      const suppressionDisposes = []
      let listDispose = null
      let disposed = false
      let refreshQueued = false

      const installSuppression = () => {
        if (disposed) return
        for (const dispose of suppressionDisposes.splice(0)) dispose()
        for (const definition of [...suppressions, compactionMarker]) {
          suppressionDisposes.push(ctx.uiConversation.events.register(definition))
        }
      }
      const scheduleRefresh = () => {
        if (refreshQueued || disposed) return
        refreshQueued = true
        Promise.resolve().then(() => {
          refreshQueued = false
          if (!disposed) installSuppression()
        })
      }
      const syncBinding = (sessionId) => {
        const binding = ctx.sessions.binding(sessionId)
        if (!binding || !binding.eventSource) {
          const stale = tracked.get(sessionId)
          if (stale !== undefined) {
            stale.unsubscribe()
            tracked.delete(sessionId)
            hidden.rangesBySession.delete(sessionId)
            hidden.compactions.delete(sessionId)
          }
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
              || event.type === 'turn/start' || (event.type === 'user/message' && event.surfaceOp))
          })
          const liveDone = !initial && change.kind === 'append'
            && fresh.some(entry => Boolean(entry && entry.event) && entry.event.type === 'command/done')
          let ranges = hidden.rangesBySession.get(sessionId) || []
          let compactions = ''
          if (structural) {
            const records = compactionRecords(entries)
            ranges = rewindRanges(entries)
            hidden.rangesBySession.set(sessionId, ranges)
            hidden.compactions.set(sessionId, new Map(records.map(record => [record.checkpointSeq, record])))
            compactions = records.map(record => String(record.checkpointSeq) + '>' + String(record.anchorSeq)).join(',')
          }
          let loadedHidden = false
          for (const entry of fresh) {
            const event = entry && entry.event
            if (!event || typeof event !== 'object') continue
            if (hidden.eventSessions.has(event)) continue
            hidden.eventSessions.set(event, sessionId)
            if (insideRanges(ranges, event.seq)) loadedHidden = true
          }
          if (structural) {
            for (const rewind of completedRewinds(entries)) {
              const key = String(sessionId) + ':' + rewind.commandId
              if (notifiedCommands.has(key)) continue
              notifiedCommands.add(key)
              if (liveDone) {
                if (rewind.ok) {
                  if (rewind.kind === 'undo') {
                    toasts.show({ kind: 'undo' })
                  } else if (isCompactMode(rewind.mode)) {
                    toasts.show({
                      kind: 'compact', turn: rewind.turn, mode: rewind.mode,
                      items: rewind.items, tokens: rewind.tokens,
                    })
                  } else {
                    toasts.show({ kind: rewind.conversation ? 'conversation' : 'files', turn: rewind.turn })
                  }
                } else {
                  toasts.show({
                    kind: 'error', text: rewind.text,
                    action: rewind.kind === 'undo' ? 'undo' : isCompactMode(rewind.mode) ? 'compact' : 'rewind',
                  }, 7000)
                }
              }
            }
          }
          record.initialized = true
          const signal = ranges.map(range => String(range.start) + ':' + String(range.end)).join(',') + '|' + compactions
          const changed = signal !== record.signal
          record.signal = signal
          if (changed || loadedHidden) scheduleRefresh()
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
      installSuppression()
      listDispose = ctx.sessions.list.subscribe(syncAll)
      syncAll()
      ctx.effect(() => () => {
        disposed = true
        if (retryTimer !== null) clearTimeout(retryTimer)
        for (const dispose of suppressionDisposes.splice(0)) dispose()
        if (listDispose !== null) listDispose()
        for (const record of tracked.values()) record.unsubscribe()
        tracked.clear()
        toasts.dispose()
      }, 'rewind: transcript')

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'rewind.toast',
        locale: NS,
        inject: () => ({ toasts }),
      }, RewindToast))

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
        createStore, normalizeTurns, commandLine, canApply, interpretExecution, format,
        rewindRanges, markerRanges, rewindMarkers, hiddenByRewind, insideRanges, isQuestionReply,
        suppressionDefinitionOf, completedRewinds, isDoubleEscape, availableModes, oldestSurfaceTurn,
        isCompactMode, isCompactionRecord, isReplayCopy, parseTurnList, hasFlag, modeCopyKey,
        undoCommandInfo, internalTurnNumbers, replayEnvelopeStart, compactionRecords, compactionNodeDefinitionOf,
      },
    }
  },
})
