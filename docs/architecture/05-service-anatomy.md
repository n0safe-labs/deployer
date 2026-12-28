# 05 — Service Anatomy

> **Status:** canonical, **normative**
> **Applies to:** `apps/api/tier/*` (BFF, services, agent, node-agent, orchestrator)
> **Answers:** the mandatory file structure and layering for every NestJS app in
> this repo.

Every app in `apps/api/` follows this structure. Deviating is a bug, not a style
choice. The Agent API (`apps/api/tier/agent`) follows the same anatomy as every
other service; it owns no domain tables and has no repositories for domain data,
calling domain services through typed clients instead. See
[30a — Agent API](./30a-agent-api.md). The rules are derived from `.github/instructions/core-rules.instructions.md`
and `docs/model-defined-api/04-backend-execution-model.md`.

## 5.1 Directory structure (mandatory)

```text
<app>/
  src/
    main.ts                       process entry (listen)
    app.module.ts                 root module (bff: bff.module.ts)
    modules/
      <domain>/                   ONE directory per domain
        <domain>.module.ts        domain module
        controllers/
          <domain>.controller.ts  ORPC surface (thin)
        services/
          <domain>/
            <domain>.service.ts   business rules
        repositories/
          <domain>.repository.ts  data access
        domain/
          <domain>/
            <domain>.entity.ts    domain entity types (Zod-derived)
        rules/                    pure rules (where the module has them)
        ports/                    cross-boundary dependencies (where needed)
        <subset>/                 sub-domains, recursively the same shape
    e2e/                          end-to-end workflows (when the app has them)
  package.json  tsconfig.json  eslint.config.ts
```

Role folders appear only where the module has that role; a module keeps its
`<domain>.module.ts` at the root. There is no `dto/` folder: contract shapes live
in `packages/contracts`.

> **Placement authority:** [19 — File structure convention](./19-file-structure.md).

## 5.2 The four primitives, and only these

| Primitive | Owns | Must NOT |
|---|---|---|
| **Controller** | binding a contract to a handler, applying middleware, delegating | hold business rules, touch the repository, build queries |
| **Service** | domain rules, validation of *meaning*, orchestration, transactions | know HTTP/ORPC, build SQL |
| **Repository** | data access for **its** aggregate | hold business rules, be called from a controller |
| **Entity** | identity, shape, invariants of a domain concept | hold behaviour that needs other entities |

Anything that is none of these is one of: a **policy** object, a **mapper**, a
**client** (for another service), or a **listener**. Name it accordingly; do not
call it a "helper service".

## 5.3 A worked vertical (real shapes)

### Entity — the aggregate root

```ts
// modules/project/domain/project/project.entity.ts
export interface Project {
  readonly id: ProjectId;
  readonly name: string;
  readonly slug: Slug;
  readonly ownerId: UserId;
  readonly createdAt: Date;
}
```

Entities come from the canonical Zod schemas in `@deployer/contracts-entities`; the
`interface` is the inferred type, never a hand-written duplicate.

### Repository — all data access for the aggregate

```ts
// modules/project/repositories/project.repository.ts
@Injectable()
export class ProjectRepository {
  constructor(@Inject(PROJECT_DB) private readonly db: Db) {}

  async findById(id: ProjectId): Promise<Project | null> {
    const row = await this.db.query.projects.findFirst({ where: eq(projects.id, id) });
    return row ? toProject(row) : null;
  }

  async listByOwner(ownerId: UserId): Promise<Project[]> {
    const rows = await this.db.query.projects.findMany({ where: eq(projects.ownerId, ownerId) });
    return rows.map(toProject);
  }

  async insert(input: NewProject): Promise<Project> { /* … */ }
}
```

The `toProject` mapper is the only place a DB row becomes a domain entity.

### Service — the rules

```ts
// modules/project/services/project/project.service.ts
@Injectable()
export class ProjectService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly slugs: SlugPolicy,
  ) {}

  async rename(actor: Actor, id: ProjectId, name: string): Promise<Project> {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundError('project', id);
    if (project.ownerId !== actor.userId) throw new ForbiddenError('not the owner');

    const slug = this.slugs.fromName(name);          // policy, not a helper
    if (await this.projects.existsBySlug(slug, id)) {
      throw new ConflictError(`slug "${slug}" is taken`);
    }
    return this.projects.update(id, { name, slug });
  }
}
```

### Controller — thin, and only transport

```ts
// modules/project/controllers/project.controller.ts
@Controller()
export class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  @Implement(projectContract.rename)
  rename() {
    return implement(projectContract.rename)
      .use(requireActor())
      .handler(async ({ input, context }) =>
        this.projects.rename(context.actor, input.params.id, input.body.name),
      );
  }
}
```

The controller contains **no** rule. Reading it tells you the shape of the call and
nothing else.

## 5.4 Layering rules (enforced)

1. **No cross-domain imports.** `modules/project/**` must not import
   `modules/service/**`. Promote genuine sharing to `shared/src/core/**` or a
   dedicated package. (Measured today: 67 violations across the monolith.)
2. **Dependency direction is one-way:** controller → service → repository →
   entity. Nothing points back.
3. **A table has one owning repository.** Cross-service reads go over the network
   (BFF) or through an explicit client.
4. **No `any`, no casts, no `@ts-ignore`.** Zero assertions in new code.
5. **Constructor injection only.** No property injection, no service locator.
6. **Interfaces + tokens for cross-boundary deps** (another service's client, the
   database connection), concrete classes for in-process collaborators.
7. **Errors are typed.** `NotFoundError`, `ConflictError`, `ForbiddenError` —
   never `throw new Error(...)`.
8. **Tests per primitive**: `*.service.spec.ts` (rules), `*.controller.spec.ts`
   (binding), repository covered through the service.

## 5.5 Front-facing modules in the BFF

The BFF has a second kind of module: a **screen** module. It still follows §5.2,
with different collaborators.

```text
apps/api/tier/bff/src/modules/
  board/                    ← a SCREEN, not a domain
    board.module.ts
    controllers/
      board.controller.ts   exposes the front-facing contract
    services/
      board.service.ts      COMPOSES sources (fan-out, join, shape)
```

The typed service clients are global (`apps/api/tier/bff/src/clients/`), not a
per-screen `clients/` folder.

Rules specific to the BFF:

- A screen service **must not** touch a database. It has no repository.
- A screen service **composes** service calls; if it needs 3 services, it calls 3.
- A screen service owns the **front's shape**; it may rename, flatten, join,
  redact, default.
- A screen controller binds a **front-facing contract**, which is composed at
  startup from the service contracts (see [04](./04-services-and-bff.md) §4.4).

## 5.6 Build & run

Each app is a workspace package under `apps/api/tier/*`. Standard scripts:

```jsonc
{
  "build":     "bun --bun pkg-build",               // real ESM bundle in dist/esm (types: false)
  "dev":       "bun --bun --watch src/main.ts",     // dev runs TS source
  "start":     "bun --bun src/main.ts",
  "prod":      "bun --bun src/main.ts",
  "type-check":"bun check --no-script",
  "lint":      "bun lint --no-script --type-aware",
  "test":      "bun --bun vitest run"
}
```

Every tier and `shared` carries a `pkg-build.config.ts` with `formats: ['esm']`,
`target: 'bun'`, `types: false`; `build` is a real artifact step, not just a type-check alias.
Dev and prod run TypeScript from `src/` through Bun, and production images compile with
`bun compile --no-script --trim` from the app directory (so the app's tsconfig decorator flags
and `@/` aliases apply). Declarations stay off because Nest private members and BFF aliases into
`shared/src` fail isolated declaration emit; `bun check --no-script` is the type gate. Use
`bun check --no-script` and `bun lint` — never raw `tsc` or `eslint`. See
[Standardization](./standardization.md) §3.

## 5.7 The tsconfig alias contract

Every app declares the same four mappings. This is what lets shared code keep its
`@/core/*` specifiers and a module be recreated in a service with no import
churn.

```jsonc
{
  "paths": {
    "@/*":         ["./src/*"],
    "@/core/*":    ["../shared/src/core/*"],     // shared platform
    "@/config/*":  ["../shared/src/config/*"],   // shared config + migrations
    "@/auth":      ["../shared/src/auth.ts"]     // shared auth factory
  }
}
```

## 5.8 Definition of done for a service

- [ ] One directory per domain under `modules/`; entity/repository/service/controller all present
- [ ] No business rule in a controller; no data access in a service
- [ ] No cross-domain imports; sharing promoted to `shared/`
- [ ] Its contract(s) implemented with `@Implement`, one handler per procedure
- [ ] Actor resolved from the forwarded claim, never from a cookie
- [ ] Typed errors for every failure path; zero `throw new Error`
- [ ] `*.service.spec.ts` covers happy, denied, not-found, conflict
- [ ] `type-check`, `lint`, `test` green
- [ ] A Dockerfile (dev + prod) and a compose entry
