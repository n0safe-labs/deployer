# Identity service (`svc-identity`)

Users, permissions, roles, approval/step-up, push subscriptions and analytics.
Owns everything identity-related **after** authentication.

## Two service idioms, deliberately, for now

Every domain is an Effect `Context.Service` served through `.effect()` handlers, but the
collaborators a service gets are wired in two different ways. `EFF-092` tracks closing the
gap; until it is closed, this table is the map.

| Domain        | Service construction                                                          | Repository resolution                               | Files                                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| user          | repository passed to `new UserService.live(users)` by a `useFactory`          | `useClass: UserRepository.live`                     | `src/modules/user/user.module.ts`, `src/modules/user/services/user.service.ts`, `src/modules/user/repositories/user.repository.ts`                               |
| push          | repository passed to `new PushService.live(subscriptions)` by a `useFactory`  | `useClass: PushRepository.live`                     | `src/modules/push/push.module.ts`, `src/modules/push/services/push.service.ts`, `src/modules/push/repositories/push.repository.ts`                               |
| role          | repository passed to `new RoleService.live(repository)` by a `useFactory`     | `useClass: RoleRepository.live`                     | `src/modules/role/role.module.ts`, `src/modules/role/role.service.ts`, `src/modules/role/role.repository.ts`                                                     |
| audit         | repository passed to `new AuditService.live(repository)` by a `useFactory`    | `useClass: AuditRepository.live`                    | `src/modules/audit/audit.module.ts`, `src/modules/audit/audit.service.ts`, `src/modules/audit/audit.repository.ts`                                               |
| approval      | repository passed to `new ApprovalService.live(repository)` by a `useFactory` | `useClass: ApprovalRepository.live`                 | `src/modules/approval/approval.module.ts`, `src/modules/approval/approval.service.ts`, `src/modules/approval/approval.repository.ts`                             |
| step-up       | repository passed to `new StepUpService.live(repository)` by a `useFactory`   | `useClass: StepUpRepository.live`                   | `src/modules/step-up/step-up.module.ts`, `src/modules/step-up/step-up.service.ts`, `src/modules/step-up/step-up.repository.ts`                                   |
| **analytics** | **zero-argument `useClass: AnalyticsService.live`**                           | **`yield* AnalyticsRepository` inside each method** | `src/modules/analytics/analytics.module.ts`, `src/modules/analytics/services/analytics.service.ts`, `src/modules/analytics/repositories/analytics.repository.ts` |

Two consequences a contributor needs to know:

- **Constructor-argument domains (`R` is narrower).** The service's method effects name only
  `Ambient | DatabasePort`; the repository is captured in the instance, so a caller does not
  provide it. Specs build `new XService.live(fakeRepository)` and call methods directly
  (`src/modules/user/services/user.service.spec.ts`, `src/modules/push/services/push.service.spec.ts`,
  `src/modules/role/role.service.spec.ts`, `src/modules/audit/audit.service.spec.ts`,
  `src/modules/approval/approval.service.spec.ts`, `src/modules/step-up/step-up.service.spec.ts`).
- **Analytics (`R` names the repository).** `AnalyticsServiceShape` methods carry
  `AnalyticsRepository | DatabasePort` (`src/modules/analytics/services/analytics.service.ts`), so
  callers and `liveSnapshot` ticks must provide the repository too
  (`src/modules/analytics/services/analytics.service.spec.ts`,
  `src/modules/analytics/controllers/analytics.controller.ts` `snapshotOf`). This is the remaining
  migration in `EFF-092`; do not copy it into a new domain.

All repositories yield `DatabasePort` **when a method runs** (`DatabasePort` is provided globally by
`src/core/database/database.module.ts`); no repository takes the database in its constructor.

## Wiring rules (the bug `EFF-084` hid)

- A `Context.Service` is the Nest token **and** the Effect key. Register the implementation as
  `useClass: X.live`, never `useValue: X.live`: `useValue` injects the class object, so
  `subscriptions.markUsed(...)` is `undefined` at call time. This exact mistake shipped in
  user/push/role/audit/approval and was only reachable through the running app, not their
  hand-built specs.
- A service that needs a collaborator it does not yield may take it as a constructor argument, but
  then the module must build it with `useFactory` + `inject`. `src/modules/push/push.module.ts` and
  `src/modules/push/push.module.spec.ts` are the reference.
- Handlers resolve only what their module's `effect/context` can see (`createModuleContext` in
  `@deployer/nest-effect`). A repository is a domain's private data access and is not exported
  unless another module legitimately needs it.
- A wiring test must boot the module and read the service from `EffectRuntime.contextFor(controller)`
  (`src/modules/push/push.module.spec.ts`, `src/e2e/module-workflows/effect-context-wiring.e2e-spec.ts`);
  a test that passes the dependency by hand cannot fail the way the app fails.

## Status of `EFF-092`

Verified 2026-11-16: the premise “Effect user domain vs constructor-DI analytics/push/permission” no
longer holds — all seven domains are Effect tags, and there is no `permission` module (permissions
live in `role` and `approval`). What remains is the idiom split above: analytics yields its
repository while the other six inject it. Closing `EFF-092` means making analytics constructor-arg
(or converting the rest), then deleting this table.
