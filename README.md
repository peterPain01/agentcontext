# AgentContext

One set of project instructions for Codex, Claude Code and Cursor. One local handoff log per Git worktree.

[![CLI checks](https://github.com/peterPain01/agentcontext/actions/workflows/ci.yml/badge.svg)](https://github.com/peterPain01/agentcontext/actions/workflows/ci.yml)
[MIT](LICENSE) · Node.js 24+ · No runtime dependencies

When a project moves from npm to pnpm, three instruction files can tell three different stories. Change `AGENTS.md` once, preview the changes, then use `doctor` in CI to catch stale copies. Keep agent-specific notes outside the generated blocks.

## Try it

Install from this checkout with Node.js 24 or newer and npm. Git is needed for local notes.

```sh
git clone https://github.com/peterPain01/agentcontext.git
cd agentcontext
npm test
npm run build
npm install -g .
```

Alternatively, run `node agentcontext.ts --help` directly. From a **target repository root** run the following commands. Supply `--root <path>` to any command to select a different checkout.

```sh
agentcontext init
# Edit AGENTS.md, then preview the affected paths
agentcontext sync --dry-run
agentcontext sync
agentcontext doctor --json
```

Example after changing the source, before running sync

```text
update   CLAUDE.md
update   .cursor/rules/agentcontext.mdc
```

| Command | Effect |
| --- | --- |
| `init` | Keeps existing AGENTS.md or creates a starter, then syncs both targets |
| `sync` | Copies the root instructions into marked blocks with a SHA-256 checksum |
| `sync --dry-run` | Shows create, update or clean for each path without writing |
| `doctor [--json]` | Checks drift, managed blocks, merge markers and explicit settings |
| `handoff --from A --to B --note "..."` | Records a short task summary for the next agent |
| `decision --note "..."` | Saves the reasoning behind a project choice |
| `log [--json]` | Reads the local timeline in chronological order |

### Switch agents mid-task

```sh
agentcontext decision --note "Use UTC for storage and convert at render time."
agentcontext handoff --from claude --to codex --note "Parser finished. Add a DST regression test."
agentcontext log
```

Ask the next agent to run `agentcontext log` in the same worktree. The labels are free text. Handoff is explicit and never reads chat transcripts or contacts an AI service. The plain-text journal lives in the worktree's Git metadata under `agentcontext/notes.jsonl`. It stays out of commits and can disappear when a worktree is removed. Avoid secrets in notes and shell history.

### Detect conflicting rules

Use the same key for rules that must agree. For example, put the following line in AGENTS.md

```md
<!-- ac:package-manager=pnpm -->
```

A local `<!-- ac:package-manager=npm -->` in CLAUDE.md will now stop sync and name the conflicting key. Keys and values are case sensitive. These checks cover explicit annotations and Git conflict markers. The CLI does not infer contradictions in prose.

### Add a CI check

Commit AGENTS.md and both generated files to the target project. After installing the CLI, run `agentcontext doctor --json` in the checkout.

| Exit | Meaning |
| --- | --- |
| 0 | Clean check or successful operation |
| 1 | Doctor found missing or stale outputs |
| 2 | Invalid input, conflicting settings, modified block or filesystem error |

## File ownership and recovery

- The root AGENTS.md is authoritative. Nested instruction files are outside the current scope.
- The CLI preserves local Claude instructions and existing text outside its managed markers. Cursor uses a dedicated, always-applied rule. An unrelated nonempty file at that path blocks sync.
- If a generated block was edited, back up the file. Move intentional changes to AGENTS.md or outside the block. Restore the block from Git, then preview and sync.
- Conflicts are checked across both outputs before writing. Replacements are per file. After an interrupted write, run doctor and review the diff. Avoid concurrent writers.
- Use trusted checkouts. Files must be regular UTF-8 text up to 4 MiB. Managed files and their parent paths must be free of symlinks.
- Remove the CLI with `npm uninstall -g @peterpain01/agentcontext`. This leaves your instructions and notes in place.

See [contribution guidelines](CONTRIBUTING.md) and [release notes](CHANGELOG.md).
