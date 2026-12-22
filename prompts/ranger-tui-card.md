<goal>
Finish card {{card}} from plans/ranger-tui-v1.md on branch {{branch}}. Do no other card.
</goal>

<context>
- plans/ranger-tui-v1.md: read "Measured facts", "Scope" and card {{card}}. The card is the spec.
- src/types.ts: shared contracts. Read-only.
- Files the card names under "Files", "Contract" and the lane table are yours. Other files may be
  stubs that throw "todo"; another worker owns them.
- node_modules/@opentui/core and node_modules/@opentui/react hold the type files for the installed
  version 0.9.19. They are correct when your memory disagrees.
</context>

<workflow>
1. Run `git branch --show-current`. If it is not {{branch}}, stop and report.
2. Write the card's tests. Run them and see them fail because the code is missing.
3. Write the smallest code that passes. Follow every numbered rule.
4. Run the card's done-check. Fix the code, not the test, until it exits 0.
5. Run `git status --short`. Stage only your files by name and commit with the card's subject.
</workflow>

<constraints>
- Edit only your card's files. If a contract is wrong or missing, stop and report the exact problem.
- Add no dependency. Do not push, change branches, or upgrade Bun.
- Write no ranger source code. Reimplement the behaviour from the card.
- Tests write only inside directories from mkdtemp. Never write to ~/.config or ~/.local/share.
- Pass file names to programs as argument arrays. A shell string is allowed only for user `shell`
  commands.
- After three failed attempts at one step, stop and report the last error.
</constraints>

<output_format>
Status: PASS or FAIL
Commit: <hash> <subject>
Files: <changed paths>
Commands: <each command and its exit code>
Risks: <anything untested or unclear, or "none">
</output_format>
