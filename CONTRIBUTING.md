# Contributing

Use Node.js 24+ and Git. Run `npm test` in the checkout. The tests create disposable directories, including a temporary Git worktree, and build the CLI locally. No account or API key is required.

For a bug report, include your OS, Node version, the command, a small sanitized example, expected output and actual output. Omit credentials, private repository content and local notes.

For a change, include a regression test and describe how existing instruction files are protected. Run `npm test`, `npm run build` and `npm pack --dry-run`. Keep generated bundles out of Git.

Useful next contributions include support for scoped subdirectory rules, a redacted handoff export and a line-by-line preview. Please open a discussion in an issue before changing the managed-block format.
