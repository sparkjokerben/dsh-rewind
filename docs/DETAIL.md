# Rewind

Snapshot the Git work tree at each turn, return files and conversation to an
earlier turn, or compact a turn range into one summary. The session is not
forked; background work keeps running.

- Open: type `/rewind` in a session, or press Escape twice.
- **Files** restores the work tree as it was at that turn start. HEAD, the
  index, and commits stay untouched.
- **Conversation** returns the model-visible conversation to before that turn.
- **Compact after / before** replaces the selected range with a summary.
- **Undo** (`/rewind undo`) reverses the last rewind once, as long as no new
  turn, compaction, or work-tree change has happened since.

Files need `git` and a working directory inside a repository. Requires
`@gooftoken/dsh-gooftoken-ui`; without it only the `/rewind` command works.
