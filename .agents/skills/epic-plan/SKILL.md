---
name: epic-plan
description: >-
  Explores a codebase, spec, or decided direction document against HEAD, aligns
  on a phased plan with the user, and files a concrete GitHub Epic with linked
  native sub-issues and a ready-to-paste handoff prompt for a fresh session to
  implement Sub-issue 1. Plans only; writes no code. Use when the user wants to
  scope multi-PR work into an epic with sequential sub-issues and session
  handoffs (also the final step of Brainstorm -> Debate -> Judge -> Epic Plan).
disable-model-invocation: true
---

# Epic Plan

Turns a codebase audit, refactor goal, or agreed direction into a GitHub Epic with concrete, ordered sub-issues that fresh agents can execute one PR at a time via `epic-ship` or `issue-ship`. (For single-PR work, use `issue-plan` instead.)

**Plans only. Never edit source code, manifests, or live cluster state in this session.**

## 1. Explore first

1. Read the repository's docs and CI workflows (`README.md`, `docs/architecture.md`, `apps/hub/README.md`, `proxmox/README.md`, `ansible/README.md`, `.github/workflows/build-hub.yml`, `kubernetes/scripts/validate.sh`, and any `AGENTS.md` / `.github/ISSUE_TEMPLATE/` if present) for conventions, checks, and architecture constraints.
2. Inspect the actual repository at `HEAD` (`git rev-parse --short HEAD`) rather than relying on memory or old closed epics. Capture baseline metrics where helpful (file/dir/line counts, hotspot sizes, caller counts).
3. Search open and closed issues first (`gh issue list --state all`) to avoid duplicating existing work.
4. Identify the **hard invariants** every sub-issue must preserve:
   - **Hub server & persistence:** zero-downtime Drizzle migrations against live PostgreSQL, existing web/mobile API contracts, plugin SDK boundaries (`apps/hub/server/plugin-boundaries.test.ts`), auth/OIDC/CSRF/permission enforcement, and graceful shutdown.
   - **Hub client (`apps/hub/client`):** Expo web export + iOS/Android parity (`.ios.tsx` exports matching base files).
   - **Infrastructure (`kubernetes/`, `proxmox/`, `ansible/`):** `kubernetes/scripts/validate.sh` passing, safe rollout/rollback steps, and no destructive cluster/Proxmox changes without explicit operator steps.
   - **Public-repo hygiene:** never include secrets, tokens, or private local paths in issues.
5. **When starting from a written direction or spec doc:**
   - Check what changed since its commit (`git log --oneline <commit>..HEAD`) and re-read every file it names at `HEAD` (a doc can be wrong even at its own commit).
   - Check for gaps in the direction itself: contradicting sentences, a behavior given for one surface (e.g. web or HTTP route) but not its siblings (iOS/Android, MCP tools, MQTT bridge, k8s manifest), misleading intermediate states between step N and N+1, or shared code treated as separate.
   - **Stop rule:** when a decision can't be built as written, costs far more than the direction assumes, or contradicts itself, stop and tell the user with the evidence and options (recommendation first) — don't quietly plan around it.

## 2. Align before filing

Pitch a concise phased plan before creating issues:
- Group work into **3–7 self-contained, reviewable phases**, ordered so every phase leaves CI 100% green on `main` and avoids misleading half-built states.
- **Measurement gates:** when a later phase's design depends on a number (latency, memory, disk footprint, bundle size), place a measurement phase before it specifying what to measure, on which target/build, a pass bar, and ordered fallbacks.
- Name concrete file targets, expected impact, compatibility notes (live Postgres migrations, persisted state, APIs, manifests), and non-negotiable invariants.
- Ask only the high-leverage tradeoff questions (1–3 max) with a clear recommendation for each, and map any remaining open questions to the phase that settles them.
- Wait for user confirmation unless the user explicitly asked you to file the epic immediately.

## 3. File the Epic and linked sub-issues

Match the repository's existing issue style (follow `.github/ISSUE_TEMPLATE/` if present; otherwise use clear headings such as `### Goals`, `### Issues` / `### Done when`, `### Context` on epics and `### Context`, `### Tasks`, `### Acceptance Criteria` / `### Done when` on sub-issues) and repo labels (`epic` + `enhancement` or `bug`, plus `hub` when touching `apps/hub/`, or `documentation` for doc work).

**Epics of bugs:** skip the 3–7 phase grouping. Each confirmed bug is one sub-issue with the `bug` label, and issues that already exist are linked rather than refiled. The epic holds the order, shared traps, and verification plan.

1. **Create the Epic first:**
   - North star / goals, baseline metrics at `HEAD`, hard invariants, compatibility/migration notes (if touching persisted data, APIs, or live k8s/Proxmox config), direction commit & "Decided while planning" decisions (when started from a direction doc), sequential execution/relay workflow, and a `Done when` / `Issues` checklist of sub-issues.
2. **Create each sub-issue** (in execution order):
   - Concrete edits by file/symbol at `HEAD`, exact invariants to preserve, anything to settle first (open questions or measurement gates), specific CI and manual/runtime verification commands (`apps/hub` checks, `gate-lock/bridge` Python tests, `kubernetes/scripts/validate.sh`, web/mobile checks), and explicit dependency/sequence order in `Context` (`Parent epic: #<epic>. Depends on #<prev>. Next sub-issue: #<next>.`).
3. **Link native GitHub sub-issues** to the epic and update the epic's checklist with exact `#NNN` links:
   ```sh
   export GH_PAGER="" PAGER="cat"
   for n in <sub-issue-numbers>; do
     id=$(gh api "repos/nverkhachoyan/homelab-cluster/issues/$n" --jq '.id')
     gh api --method POST "repos/nverkhachoyan/homelab-cluster/issues/<epic>/sub_issues" -F "sub_issue_id=$id" --jq '.number'
   done
   ```
   (If a tracker tool like `link_issue` is available, link the filed issues to the thread too.)
4. Verify `git status --short` is completely clean.

## 4. Hand off

End your reply with a compact list of the created Epic and sub-issue links, then one of these. Offer the first by default:

- **Whole epic:** a short prompt for one fresh session to run `epic-ship` on `#<epic>`. If the user asked you to start it, start one new thread with that prompt instead (`t3_thread_launch` in T3 Code, without `notifyOnCompletion`), give its link, and stop without following it.
- **One session per sub-issue:** a self-contained, ready-to-paste prompt for a fresh session to implement **Sub-issue 1** using the `issue-ship` workflow:
  - Read the epic and Sub-issue 1 only (don't burn context on unrelated closed epics).
  - Branch off `main` → implement → full local checks → PR (`Closes #<sub1>`) → wait for green CI → squash merge → delete branch & sync `main` → check off epic & comment with PR + deltas.
  - **Relay rule:** If open sub-issues remain on the epic, end with a ready-to-paste prompt for the next sub-issue; on the final sub-issue, post the full wrap-up and close the epic.
