# Projects directory — the reference filter module

This is the complete, copyable example of the filter pipeline:

```
browser ──GET /bff/projects?search=…&sortBy=…&limit=…
              │
              ▼
   packages/contracts/bff/modules/projects-directory   ← screen contract (narrow)
              │
              ▼
   ProjectsDirectoryController (bind + requireAuth)
              │
              ▼
   toProjectListQuery()  ← mapScreenFilters (screen → service)
              │
              ▼
   ScreenReadService.listProjects(ProjectListInput)
              │  typed client
              ▼
   project service: ProjectServiceImpl.listProjects
              │  mergeFilters(caller filter, memberId scope)
              ▼
   ProjectStoreImpl.findMany
              │  listBuilder(...).filter({ id: project.id, memberId: existsIn(...) })
              ▼
   Drizzle SQL
```

Each arrow keeps a different language. The browser never sees the service's
`{ operator, value }` language, and the service never sees the screen's
`search` field.

## Files

| Layer               | File                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| Screen contract     | `packages/contracts/bff/modules/projects-directory/index.ts`                                    |
| BFF controller      | `apps/api/tier/bff/src/modules/projects-directory/controllers/projects-directory.controller.ts` |
| BFF read service    | `apps/api/tier/bff/src/modules/projects-directory/services/projects-directory.service.ts`       |
| Translation (pure)  | `apps/api/tier/bff/src/modules/projects-directory/services/project-directory.translation.ts`    |
| Tests               | `.../project-directory.translation.spec.ts`                                                     |
| Service contract    | `packages/contracts/project/modules/project/list.ts`                                            |
| Inter-service scope | `apps/api/tier/project/src/modules/project/services/project.service.ts`                         |
| SQL                 | `apps/api/tier/project/src/modules/project/repositories/project.repository.ts`                  |

## Adding a filter

1. **Screen**: add the field to `projectsDirectoryQuerySchema` (and nothing
   else). `.strict()` rejects unknown parameters, so the client cannot send a
   service operator.
2. **Translation**: add one line to `PROJECT_DIRECTORY_FILTERS`:

    ```ts
    ownerId: (value) => ({ ownerId: { operator: 'eq', value } }),
    ```

    `mapScreenFilters` ignores fields with no mapping; mapping a field the screen
    does not declare is a type error.

3. **Service**: add the field to `withFiltering(...)` in the service contract if
   it is not there yet.
4. **Repository**: the `listBuilder` map is exhaustive — the build fails until
   the new field is mapped to a column or a predicate.

The last two steps are compile errors, not runtime surprises. That is the point
of the typed `FilterResolvers` map.

## Subqueries

A relation filter is a predicate, never raw SQL:

```ts
memberId: ({ value }) =>
    or(
        eq(projects.ownerId, value),
        existsIn(
            db,
            projectCollaborators,
            and(
                eq(projectCollaborators.projectId, projects.id),
                eq(projectCollaborators.userId, value)
            )
        )
    )
```

`existsIn` lives in `@deployer/shared/core/utils/drizzle-filter.utils` and
accepts `SQL | undefined`, so `and(...)` composes without a cast.

## Inter-service composition

A service adding its own scope ANDs it with whatever the caller sent:

```ts
filter: mergeFilters(query.filter, {
    memberId: { operator: 'eq', value: actor.userId },
})
```

`mergeFilters` never replaces a caller filter. It flattens pure `_and` nodes, so
composing in three layers still produces one flat AND.

## Contract rules

- The screen contract is the allowlist: a field that is not declared cannot be
  filtered, even if the service supports it.
- The service contract stays business-complete: internal callers and future
  screens can use its full operator set.
- The repository is the only place a filter becomes SQL, and its map is
  exhaustive over the contract.
- Sort fields are part of the screen contract too; a client cannot sort by a
  service field the screen does not list.
