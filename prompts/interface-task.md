<goal>
Finish task {{task}} from plans/interface-split.md on branch ui/{{task}}. Do no other task.
</goal>

<context>
- plans/interface-split.md: read "Facts already proven" and your task. This is the spec.
- src/types.ts, src/state.ts, src/theme.ts and the stubs in src/ui/: contracts. Edit only the files your
  task owns.
</context>

<workflow>
1. Run `git branch --show-current`. If it is not ui/{{task}}, stop and report.
2. Read the spec and the contract files. Use at most 10 read or search calls, then write code.
3. Write a complete first version of your source file. Then write its tests. Then fix failures.
4. Run the done-check until it exits 0. Fix the code, not the test.
5. Stage only your files by name and commit with the task's subject.
</workflow>

<constraints>
- Do not write probe files or study OpenTUI's source. The facts section answers those questions. Look up
  one specific type only when tsc reports an error.
- Add no dependency. Do not push, change branches or upgrade Bun.
- Tests write only inside directories from mkdtemp.
- If a contract is wrong, stop and report the exact problem.
- After three failed attempts at one step, stop and report the last error.
</constraints>

<output_format>
Status: PASS or FAIL
Commit: <hash> <subject>
Commands: <each command and its exit code>
Risks: <anything untested, or "none">
</output_format>
