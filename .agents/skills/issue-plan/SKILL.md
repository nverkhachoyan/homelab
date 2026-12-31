---
name: issue-plan
description: >-
  Explores a codebase at HEAD, aligns with the user on scope and tradeoffs,
  files a single well-scoped GitHub issue matching the repo's conventions and
  labels, and emits a ready-to-paste handoff prompt for a fresh session to
  implement it via issue-ship. Plans only; writes no code. Use when scoping
  single-PR work (bug, task, or enhancement) into a GitHub issue, standalone
  or optionally linked to an existing epic.
disable-model-invocation: true
---

# Issue Plan

Turns a bug report, feature request, chore, or investigation into a single concrete GitHub issue that a fresh agent session can implement in one PR via `issue-ship`.

**Plans only. Never edit source code, manifests, or live cluster state in this session.**

## 1. Explore first

1. Read the repository's docs and CI workflows (`README.md`, `docs/architecture.md`, `apps/hub/README.md`, `proxmox/README.md`, `ansible/README.md`, `.github/workflows/build-hub.yml`, `kubernetes/scripts/validate.sh`, and any `AGENTS.md` / `.github/ISSUE_TEMPLATE/` if present).
2. Inspect the actual codebase at `HEAD` (`git rev-parse --short HEAD`) rather than guessing file paths, symbol names, or behavior.
3. Search open and closed issues first (`gh issue list --state all`) to avoid duplicating or colliding with existing work.
4. Identify the **invariants** the change must preserve (live Postgres migrations, API contracts, plugin SDK boundaries in `apps/hub/server/plugin-boundaries.test.ts`, auth/OIDC/CSRF/permissions, Expo web/iOS/Android parity, cluster safety, public-repo secret hygiene) and the **verification surface** required to prove it:
   - `apps/hub`: `pnpm lint && pnpm -r typecheck && pnpm -r build && pnpm -r test` (Node test runner + PGlite)
   - `apps/hub/plugins/gate-lock/bridge`: `uv run --frozen python -m unittest`
   - `kubernetes/`: `kubernetes/scripts/validate.sh`
   - `proxmox/`: `cd proxmox && tofu fmt -check -recursive` + `TF_DATA_DIR="$(mktemp -d)"` with `tofu init -backend=false -input=false && tofu validate` (per `proxmox/README.md`)
   - `ansible/`: `cd ansible && uvx --from ansible-core ansible-playbook <playbook>.yml --syntax-check` (per `ansible/README.md`)
   - Runtime surfaces: local `DEV_BYPASS_AUTH=true pnpm dev:server` + `pnpm dev:web` (in `apps/hub`, with `hub.yaml` or `HUB_CONFIG` set), or mobile iOS/Android verification when UI/native code changes.
5. **For a bug, reproduce it before filing** where you can: follow the steps from a fresh start, measure or capture the failing output, and run a control without the trigger. Record which surfaces were reproduced vs not tested. If you can't reproduce it, say so and ask before filing.

## 2. Align before filing

Pitch a concise single-PR plan before creating the issue:
- State the problem or goal, concrete file/symbol targets at `HEAD`, non-negotiable invariants, and verification plan.
- If the scope clearly requires multiple sequential PRs, recommend switching to `epic-plan` instead of cramming it into one issue.
- Ask only the high-leverage tradeoff questions (1–3 max) with a clear recommendation for each.
- Wait for user confirmation unless the user explicitly asked you to file the issue immediately.

## 3. File the issue

Follow `.github/ISSUE_TEMPLATE/` if present; otherwise use clear headings matching the repo's conventions and existing labels (`bug`, `enhancement`, `documentation`, plus `hub` when touching `apps/hub/`):

- **Bug (`bug`):** `### Steps`, `### Seen`, `### Expected`, `### Where`, `### Unknown`
- **Task / Enhancement (`enhancement` or `documentation`):** `### Context`, `### Tasks`, `### Acceptance Criteria` (or `### What`, `### Done when`, `### Context`)

Ground the body in `HEAD`:
- Name exact files, symbols, and invariants to preserve.
- Include concrete `Acceptance Criteria` / `Done when` verification criteria matching the touched surface (CI checks plus live web/mobile/manifest verification where needed).
- Note the commit (`git rev-parse --short HEAD`) and any relevant PRs, docs, or measurements in `Context` / `Where`.
- Keep secrets, private tokens, and local host paths out of this public repo's issues.
- If the user asked to add this issue to an existing epic, link it via GitHub's native sub-issues API and add it to the epic's checklist:
  ```sh
  id=$(gh api "repos/nverkhachoyan/homelab-cluster/issues/<n>" --jq '.id')
  gh api --method POST "repos/nverkhachoyan/homelab-cluster/issues/<epic>/sub_issues" -F "sub_issue_id=$id" --jq '.number'
  ```
- If a tracker tool like `link_issue` is available, link the filed issue to the thread too.
- Verify `git status --short` is completely clean.

## 4. Emit the handoff prompt

If the user asked you to start the work, start one new thread with this prompt (`t3_thread_launch` in T3 Code, without `notifyOnCompletion`), give its link, and stop without following it. Otherwise end your reply with:
- The created issue link (and parent epic link, if attached).
- A self-contained, ready-to-paste prompt for a fresh session to implement `#<issue>` using `/issue-ship`:
  - Read `#<issue>` (and its parent epic, if linked) and the relevant repo docs (`README.md`, `docs/architecture.md`, `apps/hub/README.md`).
  - Branch off `main` → implement within scope → full local checks + runtime-matched verification → PR (`Closes #<issue>`) → wait for green CI → squash merge → delete branch & sync `main` → concise delta report.
