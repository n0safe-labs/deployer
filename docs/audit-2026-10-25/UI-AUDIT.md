# Web UI audit — 2026-11-17

*(filed in `docs/audit-2026-10-25/` alongside the earlier production-readiness audit)*

Whole-surface review of the operator console (`apps/web`), split into 15 parallel
read-only audits and consolidated in [`SUMMARY.md`](./SUMMARY.md).

**Wave 1 totals: 259 findings — 23 S1, 142 S2, 88 S3, 6 S4.** Wave 2 (30
target-design proposals) is consolidated in [REDESIGN.md](./REDESIGN.md),
[DELETE-LIST.md](./DELETE-LIST.md), [NEW-FEATURES.md](./NEW-FEATURES.md) and
[IMPLEMENTATION.md](./IMPLEMENTATION.md). Twelve S1s are surfaces
that report success they did not perform; see the S1 register in the summary.

- **Scope:** `apps/web` at `e4bcbfb6a` — 65 dashboard pages, 7 auth pages, the
  setup wizard, the appliance console, 470 route files, 60 shared components,
  plus the shared UI package the app renders through.
- **Out of scope:** the API, the orchestrator, the deployment pipeline, docs
  site, and anything that is not painted by this web app.
- **Method:** each slice is one independent audit. Every finding must cite a
  file (and line where it matters), explain the user impact, and propose a fix
  with an effort estimate. Claims that can only be settled with a browser are
  tagged **[runtime]**.
- **Limits:** the dev stack is not onboarded in this environment, so nothing was
  clicked. Rendering claims come from code, design tokens and Tailwind classes;
  contrast ratios were computed from the literal token values.
- **Rule of writing:** findings are ordered by severity, not by file. Padding is
  a defect in an audit as much as it is in UI.

## Severity

| ID | Meaning |
|---|---|
| **S1** | Broken or unusable: the task cannot be completed, data is misread, or a control cannot be reached. Fix before shipping. |
| **S2** | Major friction: works, but costs the operator time or invites mistakes (unclear state, hidden action, inconsistent pattern, poor contrast). |
| **S3** | Minor: polish, alignment, wording, density, small inconsistency. |
| **S4** | Nit: a detail only a reviewer would notice. |

## Scorecard

Each slice scores 0–5 on six dimensions (5 = exemplary, 0 = absent/broken):

| Dimension | What it asks |
|---|---|
| **Hierarchy** | Can a first-time operator tell what the page is for, what matters, and what to do next? |
| **Consistency** | Does it reuse the shared primitives and vocabulary, or re-invent them? |
| **Density** | Is the information per screen appropriate — neither airy nor cramped? |
| **States** | Loading, empty, error, partial, permission-denied, long-content. |
| **Access** | Keyboard, focus, labels, contrast, reduced motion, touch targets. |
| **Copy** | Plain language, consistent nouns/verbs, actionable labels, no filler. |

## Start here

1. [`SUMMARY.md`](./SUMMARY.md) — verdict, scorecard, the eight systemic problems,
   the 23 S1s, and the phased plan.
2. The slice report for the surface you are about to touch.
3. `_inventory.md` when the report references a component or route you cannot place.

## Index

| # | Slice | Report |
|---|---|---|
| 01 | Design system & visual language | [01-design-system.md](./01-design-system.md) |
| 02 | App shell & navigation | [02-shell-navigation.md](./02-shell-navigation.md) |
| 03 | Command center (overview) | [03-command-center.md](./03-command-center.md) |
| 04 | Nodes & cluster | [04-nodes-cluster.md](./04-nodes-cluster.md) |
| 05 | Network & providers | [05-network-providers.md](./05-network-providers.md) |
| 06 | Docker / node engine | [06-docker-engine.md](./06-docker-engine.md) |
| 07 | Projects | [07-projects.md](./07-projects.md) |
| 08 | Services | [08-services.md](./08-services.md) |
| 09 | Deployments & analytics | [09-deployments-analytics.md](./09-deployments-analytics.md) |
| 10 | Settings | [10-settings.md](./10-settings.md) |
| 11 | Auth, setup & onboarding | [11-auth-onboarding.md](./11-auth-onboarding.md) |
| 12 | States, resilience & PPR | [12-states-resilience.md](./12-states-resilience.md) |
| 13 | Accessibility | [13-accessibility.md](./13-accessibility.md) |
| 14 | Responsive & mobile | [14-responsive-mobile.md](./14-responsive-mobile.md) |
| 15 | Forms, tables & content | [15-forms-tables-content.md](./15-forms-tables-content.md) |

## Report format

Every slice report follows the same shape so the consolidation can be mechanical:

```md
# NN — <slice>

## Scorecard
| Dimension | Score | One line |

## What already works
(3–6 bullets, no praise padding)

## Findings
| ID | Sev | Area | Evidence | Problem | Impact | Fix | Effort |
(one row per finding, ordered by severity; `Effort` = S / M / L)

## Systemic issues
(patterns that need one shared fix, with the files involved)

## Quick wins
(the five or fewer changes with the best impact per line of code)

## Open questions
(decisions for the product owner, not defects)
```

## Conventions assumed by the audit

- `PageHeader` is the page-title primitive; `Panel`/`PanelHeader` the command
  center's surface; `StatStrip` the inline figure strip; `StatusBadge`/`StatusDot`
  the status vocabulary; `PageStates`/`Skeletons`/`EmptyState` the state vocabulary.
- `page({ fallback })` is the PPR frame: the shell must show the page's real
  header, not grey bars, and the fallback must be the same size as the content.
- `apps/web/AGENTS.md` forbids a top-of-page KPI card strip as the default
  information pattern (executive overviews excepted).
- Tokens live in the shared UI package; raw palette steps (`emerald-500`,
  `bg-white`) in app code are a defect, not a style choice.
