# SHARED-LINT-ALL

Status: done

Files:
- apps/api/shared/src/core/authz/authz-filter.ts — `while (true)` → `for (;;)`
- apps/api/shared/src/core/authz/escalation.property.spec.ts — dropped redundant `as Permission`
- apps/api/shared/src/core/modules/context/types/index.ts — typed record read replaces method reference (unbound-method + unsafe-return)
- apps/api/shared/src/core/modules/database/query/relation-predicates.spec.ts — pass `undefined` directly instead of an always-undefined branch
- apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts — block body for void `Effect.sync`
- apps/api/shared/src/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service.ts — removed dead `RollbackStatus`/`PreviewOperation`
- apps/api/shared/src/core/modules/domain/adapters/domain.adapter.ts — removed dead `AddDomainResponse`/`VerificationInstructions` and their imports
- apps/api/shared/src/core/modules/events/base/base-event.service.ts — typed capture of the iterator's `return` (no `bind`-on-intersection `any`)
- apps/api/shared/src/core/modules/events/bus/postgres-event-bus.service.spec.ts — braces in `vi.waitFor` arrows
- apps/api/shared/src/core/modules/events/outbox/local-event-outbox-dispatcher.service.ts — `String(row.retryCount)` in template
- apps/api/shared/src/core/modules/events/repositories/core-event-log.repository.spec.ts — `sanitizeForPostgres<unknown>(undefined)` avoids void-typed call
- apps/api/shared/src/core/modules/git/git/services/git-input.ts — `[\s\p{Cc}]/u` instead of literal control range
- apps/api/shared/src/core/modules/mesh/services/system-mesh-config.service.spec.ts — dropped `?? Effect.void`
- apps/api/shared/src/core/modules/mesh/shared/utils/mesh-server-url.utils.ts — dropped `!== null` on a non-nullable get
- apps/api/shared/src/core/modules/secrets/sealed-box.ts — dropped unnecessary `as unknown as CryptoKeyPair`
- apps/api/shared/src/core/modules/supervisors/database/database-service.supervisor.ts — dropped `?? ''`
- apps/api/shared/src/core/modules/supervisors/platform/managed-web.supervisor.ts — dropped `?? ''`
- apps/api/shared/src/core/modules/supervisors/platform/redis.supervisor.ts — dropped `?? ''`
- apps/api/shared/src/core/modules/swarm/services/node-inventory.service.spec.ts — dropped redundant `| never` in Effect R
- apps/api/shared/src/core/modules/traefik/config-builder/variables/variable-registry.ts — default type args omitted
- apps/api/shared/src/core/modules/traefik/ports/domain-route-sync.port.ts — dropped default `never` R arg
- apps/api/shared/src/core/modules/traefik/services/swarm-route-verifier.ts — default probe returns `Promise<unknown>`
- apps/api/shared/src/core/modules/triggers/base-bridge.service.ts — no `!`, no `unknown | null`, block body for void `Effect.sync`
- apps/api/shared/src/core/utils/context-filter-logger.spec.ts — `Reflect.deleteProperty`
- apps/api/shared/src/core/utils/drizzle-filter.utils.ts — `as unknown` on `Reflect.get`, removed dead `FromParam`
- apps/api/shared/src/e2e-harness/shared-api-runtime/orpc.ts — interceptor takes the context object (no destructured method), dropped `?? {}`
- apps/api/shared/src/e2e-harness/vitest/teardown.ts — `String(containerIds.length)` in templates
- apps/api/shared/src/server/health/__tests__/indicators.test.ts — `Reflect.deleteProperty`
- apps/api/shared/src/server/health/indicators/migrations.indicator.ts — single `row?.applied ?? 0` read
- apps/api/shared/src/server/preflight/__tests__/wait-policy.test.ts — `Reflect.deleteProperty`
- turbo.json — `CF_DNS_API_TOKEN`, `DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER` added to `globalEnv`
- apps/api/shared/src/core/authz/role-catalogue.module.ts — narrows `store.snapshot` before calling it (no `?.`/`!`)
- apps/api/shared/src/core/modules/auth/orpc/interceptors.ts — `logOrpcErrors` returns `StandardHandlerInterceptor<DefaultInitialContext>`, built explicitly instead of `onError` inference
- apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor.service.spec.ts — `ResolveInput` from the `live` impl (the method is not on the tag shape)
- apps/api/shared/src/core/modules/events/base/base-event.service.ts — forwarding subscription wrapper (no extracted/bound method, no `any`)
- apps/api/shared/src/core/modules/events/base/base-event.service.spec.ts — `insertMany` mock returns `Promise<void>`
- apps/api/shared/src/core/modules/git/git/services/git-clone.spec.ts — `Logger.layer([...])` (Effect 4 has no `Logger.replace`)
- apps/api/shared/src/core/modules/git/git/services/git-input.spec.ts — `raw` mock takes `string[]`, tuple reads use `?.[0]`
- apps/api/shared/src/core/modules/traefik/config-builder/variables/variable.types.ts — transformer field takes `unknown` so `Variable<T>` is covariant
- apps/api/shared/src/core/modules/traefik/config-builder/variables/variable-registry.ts — `get`/`createSchema` use `Variable`/`ZodObject` without the bogus generics
- apps/api/shared/src/server/preflight/checks.ts — `skipped` returns `Promise<CheckResult>` again

Behaviour:
- No runtime behaviour change except: the repository-URL control-character guard now also rejects U+0080–U+009F (`\p{Cc}`), and `subscribe()` returns a thin forwarding wrapper (seat accounting unchanged, `next`/`return`/`throw` still called on the original iterator so `this` stays correct).

Verification:
- Re-run `bun lint --no-script --type-aware --all` and `bun check --no-script` in `apps/api/shared`.
- Type gate pass 2 fixed: role-catalogue narrowing, oRPC interceptor typed as `StandardHandlerInterceptor<DefaultInitialContext>`, spec-only API drift (impl method, Effect 4 logger, git mock tuples, `Variable<T>` covariance), preflight `skipped` back to `async`.
- The last lint error is gone: the subscription is no longer a mutated iterator with a bound/cast `return`; `strictBindCallApply` is off in this tsconfig, which is why `bind`/`call` returned `any`.

Remaining:
- None inside `apps/api/shared`; no package outside shared needed a type change. `import/order` warnings pre-existed and are untouched; no build/test/lint/format command was run.
