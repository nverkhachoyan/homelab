---
name: epic-ship
description: >-
  Orchestrates end-to-end execution of a GitHub Epic created by epic-plan, or
  of a list of issues: reads the epic and its linked sub-issues, builds a
  dependency-ordered wave plan, hands each sub-issue to a fresh sub-agent
  running issue-ship, reviews and lands the result (synchronously by default,
  or in parallel isolated worktrees when clearly independent), verifies merges
  and carry-over notes between waves, files or re-scopes discovered issues via
  issue-plan conventions, and wraps up and closes the epic when all sub-issues
  are complete.
disable-model-invocation: true
---

# Epic Ship

Facilitates the end-to-end execution of a GitHub Epic by dispatching fresh sub-agents to ship each sub-issue via `issue-ship`, verifying state between issues, and closing the epic once all sub-issues are merged.

**Coordinate and review; don't implement.** The only source edits in the primary session are one- or two-line fixes during review. Keep the primary context lean for scheduling, review, carry-over notes, GitHub bookkeeping, and escalation.

## Inputs

| Input | Default |
| --- | --- |
| Target | An epic. Or a list of issues without one: keep their order and skip the epic bookkeeping |
| Landing | `coordinator`: sub-agents implement only, you review, commit, open the PR and merge. Or `worker`: each sub-agent runs `issue-ship` to the end |
| Implementer, escalation | The defaults in `delegate-worker` |

**Spend tokens where they matter:**

- Don't investigate what a sub-agent is about to investigate. Read sub-issues just before you dispatch them, not all at once, unless the epic doesn't settle the order.
- Never poll sub-agents or CI. Let results arrive, and use the harness's PR watch if it has one (`watch_pull_request` in T3 Code).
- Review diffs, not whole files. Keep command output to failures.
- One line to the user per merged issue.

## 1. Read the Epic & map the wave plan

1. Read the target **Epic** in full (body, comments, hard invariants, baseline metrics, and checklist).
2. Fetch all linked native sub-issues (falling back to `#NNN` links in the epic body if native sub-issues are not attached):
   ```sh
   export GH_PAGER="" PAGER="cat"
   gh api "repos/nverkhachoyan/homelab-cluster/issues/<epic>/sub_issues" --jq '.[] | {number, state, title}'
   ```
3. List the **open** sub-issues. If the epic doesn't settle their order, read them in full now. Skip already-closed sub-issues, but harvest any carry-over notes or measurement results from the epic's comments.
4. Read the relevant repo docs (`README.md`, `docs/architecture.md`, `apps/hub/README.md`, `.github/workflows/build-hub.yml`, and `AGENTS.md` if present) for repo invariants and check commands.
5. Build an ordered **wave plan** from each sub-issue's dependencies (`Depends on #<prev>`), touched files/symbols, and measurement/decision gates:
   - Default to **synchronous execution** (one sub-issue per wave, in epic order).
   - Treat every **measurement gate** or **open-question gate** as a hard barrier — downstream sub-issues cannot start until its results are verified and any fallback/scope updates are settled.
   - Group open sub-issues into a **parallel wave** only when every condition in Section 2 holds.
6. Verify local `main` is clean and up to date (`git status --short`, `git pull --ff-only` on `main`).
7. Give the user a brief kickoff summary (epic `#<epic>`, open sub-issues in order, planned serial/parallel waves, and any gates) and start dispatching.

## 2. Synchronous vs. parallel dispatch

- **Default: Synchronous (one fresh sub-agent at a time).** Dispatch the next ready sub-issue, get it merged to `main`, verify state, and forward its carry-over notes to the next sub-agent. Use the shared checkout.
- **Parallel wave (2+ fresh sub-agents concurrently):** Allowed **only** when **all** of the following are true:
  1. **No dependency edge** between the sub-issues (neither depends on the other's code, types, migrations, measurements, or decisions).
  2. **Disjoint files and shared surfaces** (no overlapping source files, Drizzle schema/migrations, `package.json`/lockfile changes, `kubernetes/` kustomizations, or shared SDK/config edits that could conflict or invalidate each other's CI).
  3. **Workspace isolation:** Every concurrent sub-agent runs in its own isolated git worktree / branch checkout — never let two concurrent sub-agents edit the same working tree.
  4. **Resource partitioning:** When sub-agents run local dev servers (`dev:server` / `dev:web`), give each worker a temporary `HUB_CONFIG` YAML file with a distinct `port:` (e.g., `8082`+), matching `HUB_URL=http://127.0.0.1:<port>`, and a distinct Expo web port (`pnpm --filter hub-client exec expo start --web --port <port>`). Never run two concurrent mobile simulator/device sessions against the same target.
  5. **Serialized landing & epic updates:** Parallel sub-agents stop at finished changes (`coordinator` landing) or at a **green PR ready to merge** (`worker` landing), and never merge or edit the epic. Once the wave's PRs are green, the primary agent serializes landing them one at a time and updates the epic centrally so concurrent sub-agents never race on `gh issue edit` or merge against stale `main`.

## 3. Brief each fresh sub-agent

Spawn a **new** sub-agent for each sub-issue (never reuse a prior sub-issue's conversation for a new sub-issue). Give every sub-agent a self-contained brief containing:

1. **Inputs:** Read `#<sub-issue>` and the relevant repo docs (`apps/hub/README.md`, `docs/architecture.md`, etc.) in full. With `worker` landing, read parent epic `#<epic>` too. Otherwise put the epic's invariants and traps for this sub-issue in the brief.
2. **Workflow:** Follow `.agents/skills/issue-ship/SKILL.md`:
   - **Coordinator landing:** Create the branch from current `main` first, then have the sub-agent run `issue-ship` in **implement-only** mode. In a parallel wave, each sub-agent does this in its own worktree.
   - **Worker landing, synchronous wave:** Execute `issue-ship` Steps 1–5 end-to-end (branch off `main` → implement → full local checks + runtime-matched verification → open PR with `Closes #<sub-issue>` and `Part of #<epic>` → wait for green CI → squash merge → delete branch & sync `main` → check off sub-issue and epic + post progress comment), **except** leave closing the epic to the primary agent and omit any copy-paste handoff prompt.
   - **Worker landing, parallel wave:** Execute `issue-ship` Steps 1–4.2 in its isolated worktree (implement → full local checks + runtime-matched verification → open PR → wait for green CI), then **stop before merging or editing the epic**.
3. **Carry-over notes:** Relevant deltas, renamed files/symbols, migration numbers, measurements, or gotchas from already-shipped sub-issues.
4. **Isolation & ports:** Required worktree/branch isolation and assigned local ports (if parallel).
5. **Boundaries:** Stay strictly within `#<sub-issue>`'s scope; clean up any dev servers or background processes started during verification; never mutate live cluster/Proxmox state; do not spawn nested sub-agents unless explicitly instructed. If an invariant cannot be met, a measurement gate misses its bar, or the issue contradicts `HEAD`, **stop and report back** with evidence and options rather than working around it.
6. **Required return report:** With `coordinator` landing, the short report from `delegate-worker`, plus carry-over notes. With `worker` landing: PR URL, merge status/SHA (or branch head if parallel), before → after file/line deltas, verification summary/evidence, carry-over notes for downstream sub-issues, and any discovered follow-up issues.

## 4. Verify & adapt between waves

After each sub-agent (or parallel wave) finishes, verify before dispatching the next wave:

1. **Land & verify clean state:**
   - **Coordinator landing:** Review the diff as `delegate-worker` Step 2 describes. Then commit, push, open a PR with `Closes #<sub-issue>` and `Part of #<epic>`, what was verified and what wasn't, and squash merge on green CI. Then update the sub-issue and epic as `issue-ship` Step 5 describes. Land a parallel wave one PR at a time.
   - **Worker landing, parallel wave:** Merge the wave's green PRs one by one (`gh pr merge --squash --delete-branch`), syncing `main` after each merge. Before merging each subsequent PR in the wave, update its branch onto the new `main` (e.g. `gh pr update-branch` or resume its sub-agent to rebase in its worktree) and wait for green CI on the updated head; if conflicts or regressions appear, send the PR back to that sub-agent to fix. Then check off each sub-issue and update `#<epic>`'s checklist and progress comment.
   - **All waves:** Confirm every shipped PR is merged (and linked if the harness provides a PR-linking tool), each shipped sub-issue is closed, `#<epic>`'s checklist and progress comment are up to date, local `main` is clean and fast-forwarded (`git status --short`, `git pull --ff-only`), and no stray background dev servers remain.
2. **Re-check the next sub-issue against `HEAD` and carry-over notes:**
   - **Still accurate:** Forward relevant carry-over notes into the next sub-agent brief and dispatch.
   - **Measurement gate or fallback triggered:** Update downstream sub-issue(s) to match the settled path before dispatching. If the outcome changes architecture or scope beyond what the epic pre-approved, pause and confirm with the user first.
   - **Discovered bug, follow-up, or missing prerequisite:** Follow `.agents/skills/issue-plan/SKILL.md` conventions (clear headings, repo labels; link via tracker tool if available):
     - *Non-blocking follow-up* (unrelated bug, cleanup, manual hardware/device check): file standalone, mention it in the epic progress comment, and continue.
     - *Blocking prerequisite* or *oversized sub-issue split*: file and link to `#<epic>` via the native sub-issues API, update `#<epic>`'s checklist and wave order, and dispatch in sequence (confirm with the user first if it adds material scope).

## 5. Failure handling & escalation

- **Mechanical failure** (lint/format miss, transient CI flake, minor rebase conflict): fix it yourself if it takes a line or two, otherwise message the same sub-agent.
- **Failed attempt:** follow the escalation steps in `delegate-worker`: same worker once more, then the escalation model, then the user.
- **Pause the epic and escalate to the user** when:
  - The escalation model has failed twice too.
  - A hard invariant in the epic cannot be preserved as written.
  - A measurement gate misses its pass bar with no pre-approved fallback.
  - A step needs the user's hands (a sign-in, physical device/hardware check, or live cluster deploy). Finish everything else first, then ask once for all of it.
  - Scope or architecture must change materially from the approved epic.
- When escalating, report what has already shipped (with PR links), the exact blocker and evidence, and 2–3 concrete options (recommendation first). Never waive invariants, skip required CI checks, or force-merge.

## 6. Wrap up & close the epic

Once every sub-issue on `#<epic>` is closed:

1. If the epic ends with a final manual or runtime verification item on merged `main`, run what can be verified locally or ask the user to run/waive any hardware or cluster-only check before closing.
2. Verify `gh api "repos/nverkhachoyan/homelab-cluster/issues/<epic>/sub_issues"` shows zero open sub-issues, every checklist item on `#<epic>` is checked, and local `main` is clean and synced (`git pull --ff-only`).
3. Post the overall wrap-up comment on `#<epic>` (all merged PR links, cumulative file/line deltas, verification summary, and any filed follow-up issues) and close `#<epic>`.
4. Report concisely to the user:
   - Closed epic `#<epic>` link
   - Compact list/table of sub-issues → merged PRs → key deltas
   - Verification summary and any open follow-up issues.
