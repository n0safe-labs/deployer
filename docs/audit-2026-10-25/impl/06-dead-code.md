# 06 — dead design-system & loader code

## Done
- Deleted `apps/web/src/assets/css/tailwind.css` and `apps/web/src/assets/css/tw-animate.css` — `rg -n "assets/css|tailwind\.css|tw-animate\.css" apps/web vendor/packages/ui` showed only `import '@/assets/css/xyflow.css'` (`ServiceDependencyGraphPanel.tsx:16`) and `@import 'shadcn/tailwind.css'` in the package sheet; post-delete `rg -n "assets/css/(tailwind|tw-animate)" apps/web/src` → exit 1.
- Deleted `apps/web/src/components/dashboard/DashboardLoadingSkeleton.tsx` — `rg -n "DashboardLoadingSkeleton|DashboardLoadingSpinner|DashboardLoadingBranded" apps/web/src` matched only its own definitions and the barrel re-export; no consumer.
- Deleted `apps/web/src/components/loading/index.ts` and `AppLoadingScreen.tsx` (all five exports) — `rg -n "AppLoadingScreen|AppLoadingMinimal|AppLoadingElegant|AppLoadingCard|AppLoadingSpinner" apps/web/src` matched only the two files; no importer of `@/components/loading`. Directory removed (empty).
- Lint: `bun lint --no-script apps/web/src/components/dashboard/index.ts apps/web/src/components/ui/map.tsx` → 2 files, 0 errors (`map.tsx` skipped by config, pre-existing). Nothing else survived to lint; the change is deletions only.

## Skipped
- `apps/web/src/components/ui/button.tsx`, `spinner.tsx` — imports still present and owned by task 04: `app/setup/_component/ErrorScreen.tsx:12` (`Button`), `app/setup/loading.tsx:1` (`Spinner`). Re-check before landing; both files are otherwise unreferenced.
- `components/dashboard/index.ts:5-8` still re-exports the deleted skeleton — barrel is outside this slice; the owner of `index.ts` must drop those four lines or the build breaks. `rg` after deletion: `apps/web/src/components/dashboard/index.ts:5,8`.
- Seven shadcn primitives (`accordion`, `alert-dialog`, `form`, `radio-group`, `scroll-area`, `slider`, `toggle-group`) — `rg -n "shadcn/(accordion|…)"` and `rg -n "from ['\"][^'\"]*/(accordion|…)"` over `apps/web/src` + `vendor/packages/ui/src` → 0 matches (no app or internal import). **Not deleted**: `vendor/` is gitignored and regenerated from `packages/ui` (`.gitignore:99`), so this is upstream/regenerated — needs a package change, not this repo.

## Risks
- `components/loading` no longer exists; anything that re-introduces `@/components/loading` fails immediately (intended).
- Barrel break above is the one thing to verify before the wave is declared green; it is a compile error, not a runtime one.
- `map.tsx` in `components/ui` remains and is not covered by the lint config; unrelated, untouched.
