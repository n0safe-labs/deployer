# AGENTS.md — `packages/ui`

Shared presentation for the dashboard, setup wizard and docs. Read the root
`AGENTS.md` first.

## What belongs here

- Reusable React components, design tokens, SVG primitives and small formatting
  helpers that two or more apps consume.
- Components are presentation-only: props in, markup out. No ORPC calls, no
  `fetch`, no `process.env`, no routing.

## Rules

- **One design system.** Reuse the existing shadcn/radix primitives and tokens
  before adding a component. A duplicate component is a bug; extend or compose
  the existing one.
- **Exports are explicit.** Add a component to the package's public entry; do not
  reach across the app boundary into a private file.
- **Server/client boundary.** Mark a component `'use client'` only when it uses
  state, effects, refs or browser APIs; everything else stays server-renderable.
- **Tests.** A component with logic (state, formatting, keyboard behaviour) gets a
  colocated `__tests__` spec. Pure markup is covered by the consuming app.
- **No app imports.** `packages/ui` may not import `apps/*`; the dependency arrow
  points from apps to packages.
- **Format and lint.** `bun run lint`, `bun run format:check` and
  `bun run type-check` must stay green.
