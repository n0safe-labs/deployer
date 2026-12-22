# Handoff: bring the dashboard in line with the new docs architecture

Paste this into a fresh session opened in `products/internal/deployer`.

## Goal

Make `apps/dashboard` match the product described in the rewritten docs (`apps/doc/content/docs/**`) and the concept page (`docs/architecture/deployer-model.html`): a **tree of groups and services**, services made of **components** (provider → builder → image → runner), environments as a dimension declared on groups, settings that cascade with provenance and enforcement, an exposure ladder, generated-but-overridable routing, and one infrastructure graph.

Read first, in this order: `docs/architecture/deployer-model.html`, `apps/doc/content/docs/concepts/groups-and-settings.mdx`, `docs/architecture/service-model.md`, `docs/architecture/infrastructure-graph.md`, `docs/dashboard-backend-gaps.md` (section 0), `apps/dashboard/DESIGN.md`, `apps/dashboard/AGENTS.md` (this Next.js version has breaking changes; check `node_modules/next/dist/docs/`).

## State of the work

Done, but **never type-checked, never run through vitest, never opened in a browser** after the last two rounds:

- Component model: `src/domains/source/` (providers, builders, runner, release plan), `src/domains/topology/` (multi-component services, persistence in localStorage), add-service launcher under `src/app/(app)/projects/_components/create-service/`.
- Tree model (new): `src/domains/tree/` — `types, catalog, path, settings, environments, exposure, move, state, seed, persist, store` and `tree.spec.ts` (hand-verified only).
- Tree screens (new): `src/app/(app)/groups/page.tsx`, `groups/[...path]/page.tsx`, `src/domains/tree/components/*` (browser, group view, settings editor with provenance and enforce, environments, blueprint, move sheet with diff, group picker), `service-placement-panel.tsx` on the service page, group-aware `create-service-sheet.tsx`, "Groups" in `src/lib/nav.ts`, "Browse as a tree" on the projects page.

## Step 0: verify before building

Run type-check, lint and vitest for the dashboard; fix everything the last rounds broke (likely: the `lucide` `Blocks` and `FolderTree` icons, UI-kit prop mismatches, `useQueries` typing in `domains/tree/store.ts`, the `group-picker` import in the create sheet). Then restart the dev compose watch (new files may not sync, and the `**/build/` sync-ignore fix needs it) and walk `/groups`, a group, a service and Add service in the browser. Dev login is the one the user gives in chat; never write credentials into files. The API only trusts the origin `http://dashboard.deployer.localhost`.

## Remaining work, in priority order

1. **Infra graph on the tree.** Today it still draws environment containers. Target: services as nodes, instances as children or a lens, groups as containers, boundaries drawn, exposure shown on edges. Files: `src/domains/infra/` (`types.ts`, `build.ts`, `layout.ts`, `query.ts`, `hooks.ts`).
2. **Make the tree the main navigation.** Projects list, breadcrumbs and the command menu should address things by path (`northwind/storefront/shop`); `/projects/<id>` should resolve to its group.
3. **Close model gaps** found by the agents:
   - Enforced merge keys are not protected.
   - Blueprints are inherited whole, not per field.
   - Environment declarations cannot be edited in place.
   - Renaming a group leaves no redirect.
   - Replace the invented primitive and stack options in the Blueprint panel with the launcher's catalog (`domains/topology/primitive-profile.ts`).
4. **Settings that actually do something**: have the add-service flow, routing defaults, release rollout and approvals, network stance and the `_internal` group read the resolved settings instead of their own constants.
5. **Exposure ladder in the ports UI**: replace project/global with process, service, group, ancestor, public (`domains/topology` port editors, network screens, `exposure.ts`).
6. **Environments as a dimension**: instances (`shop@production`) in service pages, releases and the graph; the previews screens belong to the earlier forked session.
7. **Runtime tab** duplicates runner settings: merge it into the component's runner editor.
8. **Docs parity pass**: for every docs page, find the screen it describes and mark gaps; features not available stay labelled Planned on both sides.

## Constraints

- Real API has only flat projects. Real projects are top-level groups; nested groups and services live in the browser only and are labelled Preview. Do not invent backend endpoints; list needs in `docs/dashboard-backend-gaps.md`.
- Docs are product-only, no code. Pages use the `<Mermaid chart={`...`} />` component, and frontmatter values must be quoted.
- UI kit: `@deployer/ui/dashboard`. Read its sources before using a component. `EmptyState` takes `hint`, `InlineAlert` tone is `warn`, `DataTable` `hideBelow` is sm/md/lg only.
- Design: "shipping yard" (`DESIGN.md`); plain product language, sentence case.
- Do not commit unless asked; no attribution lines in commits or PRs.
- Sub-agents doing dashboard code should not run commands; the main session runs the checks.
- Backend work (contracts, migration, tree entities) is a separate effort and has not started; earlier attempts were blocked by sandbox limits (no bun/node visible).
