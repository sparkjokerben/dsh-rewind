# @gooftoken/dsh-rewind

DeepSeek Harness plugin: snapshots the Git work tree at each turn, rewinds files
and conversation inside the current session, and compacts a turn range.

## Usage

Type `/rewind` in a Web GUI session, or press Escape twice. Up/down selects a
turn, left/right switches the action, Enter applies:

| Action | Effect |
| --- | --- |
| Files & conversation | Restore the work tree to that turn start and return the conversation to before it |
| Conversation | Return the conversation only |
| Files | Restore the work tree only |
| Compact after | Replace that turn and everything after it with a summary |
| Compact before | Replace everything before it with a summary |

The session is not forked and background work keeps running. After a rewind the
target turn's prompt returns to the composer, text only, so it can be edited and
resent. The last rewind can be undone once with `/rewind undo` or the footer's
**Undo last rewind**, as long as no new turn, compaction, or work-tree change
has happened since.

```text
/rewind list [--json]
/rewind apply <turn> [--files] [--conversation] [--compact-before|--compact-after] [--dry-run] [--json]
/rewind undo [--dry-run] [--json]
```

## Install

Install together with `@gooftoken/dsh-gooftoken-ui`. Without it the plugin
still loads and keeps the `/rewind` command, shows a reminder at the bottom of
the page, and registers no picker or toast. File rewind needs `git` on the Host
and a session working directory inside a Git repository.

## Limits

- File rewind restores the whole work tree at that turn start, including shell
  edits, manual edits, and files written since by running jobs. Ignored files,
  files outside the repository, and submodule contents are not covered. HEAD,
  the index, and commits are untouched.
- Rewind and compaction are refused while a foreground turn runs. Background
  work is never interrupted.
- Compaction costs one model call and may take tens of seconds; conversation
  rewind does not.
- The picker compares the current tree against every checkpoint when it opens,
  which takes a moment in large repositories. It has no per-file preview.

## Configuration

`storageDir=~/.dsh/rewind`, `timeoutMs=30000`, `outputMaxBytes=8388608`,
`maxPathsPerRestore=1000`, `retentionDays=30`. Mechanics:
[docs/DESIGN.md](docs/DESIGN.md).

Apache-2.0 licensed.
