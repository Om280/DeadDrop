# Specialist review agents

DeadDrop uses four project-level Claude Code subagents (Claude Code 2.1.330, native custom subagents). They investigate and
review; **the main session is the project lead and the only one that edits, integrates, commits or pushes** (pushing still needs the
owner's approval).

| Agent | File | Does | Tools | Model |
|---|---|---|---|---|
| `design-critic` | `.claude/agents/design-critic.md` | Critiques real screenshots against the Graphite / Editorial Computing system; prioritised findings with concrete refinements | Read, Glob, Grep (no Bash, no Edit/Write) | inherit |
| `frontend-architect` | `.claude/agents/frontend-architect.md` | Maps React/TS architecture, data flow, reusable components and risks; recommends an ordered implementation plan with files | Read, Glob, Grep (no Bash, no Edit/Write) | sonnet |
| `accessibility-reviewer` | `.claude/agents/accessibility-reviewer.md` | Contrast (both themes), keyboard and focus, names and semantics, High Contrast, text size and scaling; runs the contrast test and render audit | Read, Glob, Grep, Bash (guarded) | inherit |
| `qa-engineer` | `.claude/agents/qa-engineer.md` | Runs suites, type-check, lint, build, e2e, render audit; finds regressions and coverage gaps | Read, Glob, Grep, Bash (guarded) | sonnet |

**Read-only enforcement.** Every agent has `disallowedTools: Write, Edit, NotebookEdit`. The two agents that need Bash also run
`.claude/hooks/readonly-bash.mjs` as a `PreToolUse` hook, which blocks Git state changes (commit, push, reset, checkout, …), file
writes and deletes (`rm`, `mv`, `cp`, redirects, `sed -i`, PowerShell file cmdlets) and package or registry commands (`npm install`,
`npm audit`, …). Self-test: `node .claude/hooks/readonly-bash.mjs --self-test`. The hook is a safety net, not a sandbox: an
interpreter one-liner could still write, so the agents' instructions also forbid it, and the main session reviews `git status` after
every delegation.

## Invoking

- In the conversation, ask the main session, e.g. "Have the design-critic review `design-audit/screens/foundation-final/04-*`", or
  mention one directly: `@agent-design-critic`.
- The main session delegates with the Agent tool (`subagent_type: "qa-engineer"`), several in one message to run in parallel.
- Definitions are loaded at session start; after adding or changing a file in `.claude/agents/`, start a new session if the running
  one does not list the agent.

## Coordination per screen phase (design-audit/09-roadmap.md)

1. **In parallel:** `frontend-architect` maps the current implementation; `design-critic` reviews the current captures and the proposed
   composition; `accessibility-reviewer` reviews the requirements.
2. **Main session** compares the reports, resolves disagreements (spec and accessibility constraints win over taste; data integrity
   wins over completeness), writes one implementation plan, and implements it.
3. **Main session** captures both themes at 1920×1080, 1440×900, 1280×800.
4. **In parallel:** `qa-engineer` verifies the change; `design-critic` critiques the new captures; `accessibility-reviewer` re-checks.
5. **Main session** applies refinements, re-verifies, commits in logical commits, and stops for the owner's review.

Delegate only with a defined question and a useful output; do not spawn agents to increase their number. Tightly coupled
implementation is never split across agents.

## Avoiding Git conflicts

- Review agents cannot edit or commit (above), so concurrent reviews cannot conflict.
- Implementation stays in the main session. If independent implementation work is ever delegated, each task gets either its own Git
  worktree (`isolation: "worktree"` on the delegation, which starts from the default branch) or an explicitly disjoint set of files
  named in the brief, and no two tasks may own the same file.
- Every agent reports its findings and the files it read or would change; the main session reviews diffs before integrating, and only
  the main session commits.

## Agent Teams (not enabled)

Claude Code's experimental Agent Teams (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) run each teammate as a full separate session that
messages the others and shares a task list. Benefit: teammates can debate and cross-check each other directly. Costs and risks:
significantly more tokens; `/resume` and `/rewind` do not restore teammates; task status can lag; teammates inherit the lead's
permission mode; two teammates editing one file overwrite each other; and with the flag on, named subagents launch as teammates
instead. DeadDrop's reviews are independent questions with a single integrator, which ordinary subagents handle at lower cost, so
Teams stay off unless the owner decides otherwise.
