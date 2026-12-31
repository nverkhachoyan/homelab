---
name: issue-ship
description: >-
  Executes a GitHub issue end-to-end — standalone or as a sub-issue of an Epic:
  reads the issue (and parent epic if present), implements on a clean branch
  while preserving invariants, passes all local CI and runtime verification,
  opens a PR, squash merges on green CI, syncs main, updates the issue and
  parent epic (closing the epic on its final sub-issue), and emits a
  ready-to-paste handoff prompt if open epic sub-issues remain. Also has an
  implement-only mode for workers whose coordinator reviews and lands the change.
disable-model-invocation: true
---

# Issue Ship

Ships one GitHub issue cleanly from `main` to squash merge, whether it is a standalone issue or a sub-issue of a tracked Epic.

## Modes

- **Full (default):** every step below.
- **Implement only:** when the brief says so. The coordinator has already created the branch and will review, commit and land the change.
  - Do step 1 without the branch, metrics or epic. The brief has what you need from the epic.
  - Do step 2, but leave the changes uncommitted.
  - In step 3, run the targeted tests plus format/lint and typecheck (and build/manifest validation when required by the brief). Still verify on the matching runtime, before and after the fix.
  - Skip steps 4–6. Stop your servers, start no subagents, and send the report described in `delegate-worker`.

## 1. Read & verify starting state

1. Read the **target issue** in full.
2. Check whether the issue belongs to a **parent epic** (via `gh api "repos/nverkhachoyan/homelab-cluster/issues/<n>/parent"` or an explicit epic link in the issue body/comments):
   - **If linked to an epic:** read the epic in full too (for hard invariants, ordering, and checklist). Skip unrelated closed epics unless explicitly referenced as required context.
   - **If standalone:** proceed with the issue alone.
3. Read the relevant repo docs (`README.md`, `docs/architecture.md`, `apps/hub/README.md`, `proxmox/README.md`, `ansible/README.md`, `.github/workflows/build-hub.yml`, and `AGENTS.md` if present) for conventions, checks, and invariants.
4. Ensure local `main` is clean and up to date (`git status`, `git pull --ff-only` on `main`), then create a focused branch (e.g. `fix/<short-slug>`, `feat/<short-slug>`, `refactor/<short-slug>`, `chore/<short-slug>`).
5. Record quick before-metrics for the touched area (file/dir/line counts) so you can report exact deltas afterward.

## 2. Implement within scope

- Complete every item in the issue's requirements and checklist while honoring **every hard invariant** stated in the issue (and its parent epic, if linked).
- Keep commits clean using Conventional Commits (matching repo history, e.g., `feat(hub): ...`, `fix(frigate): ...`, `refactor(hub): ...`; no co-author or attribution lines).
- Do not creep out of scope or into later epic sub-issues; if you discover an unrelated bug or follow-up, file a separate issue (or note it for the epic comment and next-session prompt when working inside an epic).
- Update any directly affected tests, Drizzle migrations (`pnpm db:generate` when changing `apps/hub/server/db/schema.ts`), docs, or boundary tests required to keep CI green.
- Never apply changes directly to the live cluster, Proxmox hosts, or hardware bridges unless explicitly asked.

## 3. Verify locally before pushing

1. Run the full local check suite matching every area touched, fixing every failure before opening the PR:
   - **`apps/hub/`** (matches `.github/workflows/build-hub.yml`):
     ```sh
     cd apps/hub && pnpm lint && pnpm -r typecheck && pnpm -r build && pnpm -r test
     ```
   - **`apps/hub/plugins/gate-lock/bridge/`**:
     ```sh
     cd apps/hub/plugins/gate-lock/bridge && uv run --frozen python -m unittest
     ```
   - **`kubernetes/`**:
     ```sh
     kubernetes/scripts/validate.sh
     ```
   - **`proxmox/`** (per `proxmox/README.md`):
     ```sh
     (cd proxmox && tofu fmt -check -recursive && tmp="$(mktemp -d)" && trap 'rm -rf "$tmp"' EXIT && TF_DATA_DIR="$tmp" tofu init -backend=false -input=false && TF_DATA_DIR="$tmp" tofu validate)
     ```
   - **`ansible/`** (per `ansible/README.md`):
     ```sh
     (cd ansible && uvx --from ansible-core ansible-playbook <playbook>.yml --syntax-check)
     ```
2. **Match verification to the touched surface.** Node unit tests do not prove Expo web rendering, `.ios.tsx` native UI, WebRTC/Frigate playback, live OIDC/push flows, or physical device behavior. If the issue touches client UI or runtime behavior, verify against the matching surface (e.g. `DEV_BYPASS_AUTH=true pnpm dev:server` + `pnpm dev:web` in `apps/hub` with `hub.yaml` or `HUB_CONFIG` set, or a device/simulator check when available) and include concrete command/output evidence in the PR body. If a surface (such as iOS/Android hardware, live MQTT devices, or cluster rollout) cannot be verified in this session, say so explicitly in the PR body rather than claiming full verification.

## 4. Open PR, wait for CI, squash merge

1. Push your branch and open a PR against `main`:
   - Clear summary, verification evidence (including any unverified runtime/hardware surfaces), `Closes #<issue>`, and `Part of #<epic>` (if linked to an epic).
   - Link the PR if the harness provides a PR-linking tool.
2. Wait for all GitHub CI checks to pass (fix and push if anything fails in CI). Note that `.github/workflows/build-hub.yml` only triggers on `apps/hub/**` and workflow changes; for infra/doc-only PRs, rely on the local checks from Step 3.
3. Squash merge into `main`, delete the remote branch, switch back to local `main`, and fast-forward pull so the local checkout is clean and current.

## 5. Update the issue (and Epic, if linked)

1. Check off completed checklist items on `#<issue>` if it has one (and post any required measurements/notes if the issue asks for them).
2. **If linked to a parent epic:**
   - Check off the completed sub-issue in the epic's checklist.
   - Post a concise progress comment on the epic with:
     - Merged PR link
     - Before → after file and line count deltas
     - Any carry-over notes or gotchas for downstream sub-issues
   - **If this was the final open sub-issue:** post the overall epic wrap-up (before/after summary, total file/line deltas, all merged PR links) and close the epic.

## 6. Report & hand off

1. Walk the user concisely through what shipped: PR link, before/after file & line deltas, verification summary, and 1–2 concrete before/after code snippets.
2. **Relay rule (when linked to a parent epic):** Check the epic for remaining open sub-issues:
   - **Work remains:** End your reply with a self-contained, ready-to-paste prompt for the next session naming the epic (`#<epic>`), the next sub-issue (`#<next>`), any fresh carry-over notes from your PR, and instructing the next agent to follow `/issue-ship` (implement → full checks → PR → squash merge → update epic → emit next prompt if work remains).
   - **Epic complete:** State that `#<epic>` is closed and no further handoff prompt is needed.
   - **Standalone issue:** No relay prompt is needed.
