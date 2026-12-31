---
name: interrogate
description: >-
  Proof-gated adversarial review and blast-radius check for a branch diff or PR:
  states the intent, proves the single safety fact the diff depends on by
  running real code, tries to break the change, and keeps only findings proven
  by an actual run. Read-only; applies no fixes. Use when asked to interrogate,
  adversarially review, stress-test a diff, or check the blast radius of a
  change.
disable-model-invocation: true
---

# Interrogate

Try to break a change and verify its blast radius. A finding survives only when an actual run proves it. Report findings; do not modify tracked files.

## 1. Frame the intent

Determine scope (named files/PR, or `git diff` from merge-base with `main` through the working tree). Restate the intent in 2–3 plain sentences from the user's request, commit messages, and diff—including any subtle behavior change the diff does not spell out. Ask only if the intent is genuinely ambiguous.

## 2. Prove the key safety fact (blast radius)

Grep callers only as a starting point; the real bugs live where grep stops (Drizzle migrations against pre-existing live Postgres state, OIDC/CSRF/token scope checks, plugin SDK boundaries, `.ios.tsx` vs web/Android module resolution, Frigate WebRTC/SDP/proxy rules, MQTT reconnect/retain/signing semantics, async shutdown/timer leaks, k8s manifest rendering, or leaked secrets/host details in a public repo).

1. Name **the one or two facts** the change is safe because of.
2. Push each fact as far down this ladder as is cheap, and state where it stopped:
   1. **Asserted** — worthless on its own.
   2. **Cited** — exact `file:line` (including library source or manifest).
   3. **Traced** — walked the execution path step by step to show the failure cannot reach.
   4. **Executed** — a test or throwaway script importing the real code (e.g. Node + PGlite, Hono route test, `kubectl kustomize` / `validate.sh`, Python `unittest`) that fails loud if wrong.
   5. **Observed live** — reproduced on the matching surface (e.g. local `DEV_BYPASS_AUTH=true pnpm dev:server` + `pnpm dev:web` in `apps/hub` with `hub.yaml` or `HUB_CONFIG` set, or a simulator/device; never mutate live production cluster/Proxmox state during a read-only review).

## 3. Try to break it (proof or drop)

Probe edge cases, cross-platform behavior (web vs `.ios.tsx`/Android), auth/permission bypasses, partial failure and shutdown/cleanup paths, migration upgrades from older DB schemas, and config/env validation. For large or risky diffs, optionally fan out 2–3 independent reviewers (preferring different models when available) with the same scope and intent, then independently rerun every reported command.

**Strict survival bar:**
- Keep a finding **only** when a real run (failing test, repro script, or command output) shows behavior that contradicts the intent.
- Drop style nitpicks, naming preferences, speculative "what if a future change does X", and anything not proven by execution.
- Merge findings that share a root cause.
- Clean up any temporary repro scripts/processes before reporting. "No verified findings" is a valid outcome.

## Output

- **Intent:** plain restatement of what the change does.
- **Key safety fact:** statement, proof level (1–5), and command/output (or `unproven`).
- **Verified findings:** for each, title, `file:line`, exact command, actual output, and required behavior.
- **Cleared risks:** high-risk paths checked and why they hold.
- **Dropped:** count of unproven/out-of-scope hypotheses dropped and brief reason.
