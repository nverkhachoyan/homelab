---
name: correct
description: >-
  Turns recurring agent mistakes or repeated corrections into durable repo
  safeguards instead of more prose: mines history, issues, and gotchas for
  mistake classes, fixes each at the highest level that holds (architecture,
  types, invariant test/CI check, behavior test, docs last), proves each new
  check fails on a real violation, and deletes replaced prose. Use when the
  user says agents keep making the same mistake or invokes /correct.
disable-model-invocation: true
---

# Correct

When agents repeat a mistake, change the repo so the next agent cannot make it. Assume a future agent only sees the files it opens, copies the nearest pattern, and takes the shortest path that compiles.

## 1. Identify mistake classes

If the user named a mistake, start there. Otherwise inspect recent commits/reverts, PR review comments, `docs/architecture.md`, `apps/hub/README.md`, `proxmox/README.md`, `ansible/README.md`, and `AGENTS.md` (if present). Group recurring failures into distinct classes (a pattern that happened 2+ times, or a high-cost single bug like a crash, broken migration, auth bypass, secret leak, or bad deploy).

## 2. Pick the highest level that holds

Evaluate levels in strict order and stop at the first one that prevents the mistake cleanly without locking in brittle structure:

1. **Architecture / single source of truth** — give state one owner, remove dead/legacy patterns an agent might copy, replace hand-synced lists with one table or Zod schema.
2. **Types** — make illegal states unrepresentable or narrow signatures so bad calls fail `pnpm -r typecheck`.
3. **CI / invariant check** — add a focused check alongside existing boundary/invariant tests (e.g. `apps/hub/server/plugin-boundaries.test.ts` or a dedicated `*.test.ts` in `apps/hub/server/` or `apps/hub/client/test/`, keeping `apps/hub/biome.json` focused; or a validation check in `kubernetes/scripts/validate.sh`) whose failure message names the exact replacement file, API, or pattern.
   - *Guardrail:* do **not** encode speculative or unaudited architectural/import boundary rules that will rot as the codebase evolves. Encode concrete runtime, build, security, migration, or platform invariants (cross-SDK leaks, missing `.ios.tsx` parity, unsafe raw SQL, broken manifest renders, auth/CSRF regressions).
4. **Behavior test** — assert user- or operator-observable behavior (e.g., Node + PGlite server tests or client logic tests) so the test fails when behavior breaks and survives internal refactors.
5. **Docs (last resort)** — only for irreducible judgment calls that cannot be checked mechanically.

## 3. Prove and clean up

For each accepted class (one focused commit per class when shipping multiple):
1. Implement the fix or check.
2. **Prove the check fails** on a real past violation (either via a dedicated unit test or a temporary scratch violation that you revert) — a check never seen failing proves nothing.
3. Run the relevant repo checks:
   - `cd apps/hub && pnpm lint && pnpm -r typecheck && pnpm -r build && pnpm -r test`
   - `cd apps/hub/plugins/gate-lock/bridge && uv run --frozen python -m unittest` (if touching the gate-lock bridge)
   - `kubernetes/scripts/validate.sh` (if touching Kubernetes manifests)
4. **Delete duplicate prose** in `README.md` or `docs/` that the new check now enforces (leave at most a one-line pointer if the *why* still helps readers).

## Output

For each class: evidence (commits/files/gotchas), chosen enforcement level, why a higher level did not fit, how the new check was proven to fail, and any prose removed.
