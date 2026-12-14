# AGENTS.md — packages/*

Read the root `AGENTS.md` first. A package's own `AGENTS.md` (where it exists) overrides this one.
Canonical placement rules: [`docs/architecture/19-file-structure.md`](../docs/architecture/19-file-structure.md).

## Layout

```
packages/<pkg>/            a workspace: package.json at this level
packages/<group>/<pkg>/    a group dir is NOT a package — its children are
                           (`packages/nest/effect` = `@deployer/nest-effect`)
```

Most packages keep sources under `src/` with `src/index.ts` as the root entry. Two exceptions:

- **Contracts packages** (`packages/contracts/<svc>`) are flat: the root `index.ts` re-exports
  `modules/<feature>/`, one folder per feature, and that folder is the scope (its `index.ts` is
  the export). `contracts/common` and `contracts/entities` use `src/` instead.
- A group dir has no `package.json`; never add one there.

## Rules

- **`src/index.ts` is pinned.** It is the `"."` entry in the `exports` map: rename or delete it and
  every consumer fails to resolve. Same for any path an `exports` key names — `packages/auth`
  `"./server"` maps to `src/server/index.ts`, so that folder keeps its name and nesting.
- **Wildcard subpaths pin the suffix.** A package with `"./*"` exposes every top-level source path as
  a public specifier: `@deployer/schema/global/project/deployment` resolves
  `src/global/project/deployment.ts`. Renaming or moving that file breaks imports the compiler
  cannot warn you about at the call site — grep the specifier first, and only rename when you can
  update every caller.
- **Deep import over barrel**, unless the barrel is load-bearing (it is the pinned public surface, or
  it holds the only valid re-export order for types). A barrel added only to shorten a path is cargo.
- **Pair folder once a dir exceeds ~4 TS files**: `<name>/<name>.ts` + `<name>.spec.ts`, so a test
  stays beside its subject and the dir stops being a pile. Below that, flat is correct.
- A concept used by two packages is lifted into the lower one (or `@deployer/shared-utils`), never
  copied. Two copies drift, and both pass their own tests.

## Verify

`cd packages/<pkg> && bun check --no-script` (one gate, memory flags, see root rule 4c).
