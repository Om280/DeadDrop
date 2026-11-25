// PreToolUse guard for DeadDrop's read-only review agents (qa-engineer, accessibility-reviewer).
// They may run tests, audits and inspection commands, but never change the repository or its history.
// Claude Code passes the tool call as JSON on stdin; exit code 2 blocks it and shows stderr to the agent.
const BLOCK = [
  [/\bgit\s+(commit|push|merge|rebase|reset|revert|checkout|switch|restore|stash|clean|add|rm|mv|tag|branch\s+-[dDmM]|cherry-pick|am|apply|worktree\s+(add|remove))\b/, 'changes Git state'],
  [/(^|[;&|]\s*)(rm|rmdir|del|erase|mv|move|ren|rename|cp|copy|xcopy|robocopy|mkdir|touch|truncate|tee)\b/, 'writes or deletes files'],
  [/\b(sed|perl)\s+(-[a-zA-Z]*i|--in-place)/, 'edits files in place'],
  [/\b(npm|npx|pnpm|yarn)\s+(i|install|add|remove|uninstall|update|upgrade|ci|audit|publish|version|link)\b/, 'changes dependencies or contacts a registry'],
  [/\b(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item)\b/i, 'writes or deletes files'],
  [/(^|[^0-9&>])>{1,2}(?!\s*(\/dev\/null|nul\b|&))/i, 'redirects output into a file'],
]

export function verdict(command) {
  for (const [re, why] of BLOCK) if (re.test(command)) return `Blocked: this command ${why}. Review agents are read-only; report the change to the main session instead.`
  return null
}

// Self-check: node .claude/hooks/readonly-bash.mjs --self-test
if (process.argv[2] === '--self-test') {
  const allowed = ['npx vitest run', 'npm run lint', 'npm test', 'git status', 'git log --oneline -5', 'git diff --stat', 'node design-audit/tools/audit-render.mjs dark', 'npx tsc -b 2>&1 | head', 'grep -rn foo src > /dev/null']
  const blocked = ['git commit -m x', 'git push', 'git reset --hard', 'rm -rf src', 'echo hi > src/a.ts', 'npm install x', 'sed -i s/a/b/ f', 'cat a >> b', 'git checkout -- .', 'npx vitest run; rm x']
  const bad = [...allowed.filter((c) => verdict(c)), ...blocked.filter((c) => !verdict(c))]
  if (bad.length) {
    console.error('self-test failed for:', bad)
    process.exit(1)
  }
  console.log(`self-test ok: ${allowed.length} allowed, ${blocked.length} blocked`)
  process.exit(0)
}

let input = ''
process.stdin.on('data', (d) => (input += d))
process.stdin.on('end', () => {
  let command = ''
  try {
    command = JSON.parse(input).tool_input?.command ?? ''
  } catch {
    process.exit(0) // not a Bash call we understand: let Claude Code's own permissions decide
  }
  const why = verdict(command)
  if (why) {
    console.error(why)
    process.exit(2)
  }
  process.exit(0)
})
