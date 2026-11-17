import { describe, expect, it } from 'vitest'

import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

import { appContract } from './app-contract'

/**
 * The HTTP surface the BFF serves IS the contract it publishes — no more, no less.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * A contract is a promise; a `@Implement` is the only thing that keeps it. Mounting a
 * namespace in `serviceSurface()` and forgetting the controller leaves a procedure the
 * front can type-check against and that answers `404` at runtime. The reverse — a
 * controller still bound to a procedure the contract dropped — cannot happen through the
 * type system either, because it is the contract that decides the route.
 *
 * `e2e/delegation-workflows/delegated-surface.e2e-spec.ts` proves the routes answer over a
 * real socket. This proves the route TABLE, without a database or a boot: the two fail
 * for different reasons and either alone leaves a hole.
 *
 * ── WHY THE EXTRA ROUTES ARE LISTED ─────────────────────────────────────────
 * The BFF also serves HTML pages and ops probes that are deliberately not API
 * procedures. They are named here so "not in the contract" stays a decision instead of
 * an accident; adding one is a one-line edit, not a mystery failure.
 */
const NON_CONTRACT_ROUTES: readonly string[] = [
    // The operator's console pages, served as HTML (not procedures).
    'GET /manage/login',
    'GET /manage/web-app',
    'GET /setup/done',
    // The spec itself, and its browser.
    'GET /openapi.json',
    'GET /reference',
    // Liveness probes the orchestrator polls before the API is ready.
    'GET /health/platform',
    'GET /health/platform/ready',
]

/**
 * Procedures the public contract declares with no handler in this app.
 *
 * `template.*` is served by `svc-project` (its controller binds `templateContract`) but
 * the BFF has no delegation controller for it: `scripts/gen-bff-delegation.py` has no
 * `template` target, and `serviceSurface()` does not list it. So the contract advertises
 * eighteen procedures the BFF answers `404` for. Contracting or delegating them is a
 * change with its own decision (the catalogue is not read by any web screen today); until
 * then the gap is listed, and the list can only shrink.
 */
const KNOWN_UNSERVED: readonly string[] = [
    'DELETE /templates/{}',
    'GET /templates',
    'GET /templates/{}',
    'GET /templates/compatibility/matrix',
    'GET /templates/installations',
    'GET /templates/version-migrations',
    'POST /templates',
    'POST /templates/compatibility/validate',
    'POST /templates/install',
    'POST /templates/resolve',
    'POST /templates/resolve-set',
    'POST /templates/validate',
    'POST /templates/validate-set',
    'POST /templates/validate/semantic',
    'POST /templates/validate/structural',
    'POST /templates/version-migrations/apply',
    'POST /templates/version-migrations/preview',
    'PUT /templates/{}',
]

/**
 * `import.meta.glob` is Vite's, and this workspace does not pull `vite/client` into the
 * TypeScript program — so it is read through one narrow cast instead of a global
 * declaration that would collide with the test runner's own types.
 */
const glob = (
    import.meta as unknown as {
        glob: (
            patterns: string[],
            options: { eager: true }
        ) => Record<string, Record<string, unknown>>
    }
).glob

const controllers = Object.values(
    glob(
        [
            '../**/*.controller.ts',
            '!../**/*.spec.ts',
            '../modules/delegation/generated/*.delegation.ts',
        ],
        { eager: true }
    )
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

const served = collectControllerRoutes(controllers)
const contracted = collectContractRoutes(appContract)

const servedKeys = new Set(served.map(routeKey))
const contractedKeys = new Set(contracted.map(routeKey))

describe('the BFF HTTP surface', () => {
    it('really walked both sides (the enumeration is not empty)', () => {
        expect(controllers.length).toBeGreaterThan(20)
        expect(contractedKeys.size).toBeGreaterThan(250)
    })

    it('serves every procedure the composed contract declares', () => {
        const missing = contracted
            .map(routeKey)
            .filter((key) => !servedKeys.has(key))

        expect(
            missing.sort(),
            'a contract procedure with no @Implement answers 404 at runtime'
        ).toEqual([...KNOWN_UNSERVED].sort())
    })

    it('serves nothing outside the contract except the listed pages', () => {
        const extra = served
            .map(routeKey)
            .filter(
                (key) =>
                    !contractedKeys.has(key) &&
                    !NON_CONTRACT_ROUTES.includes(key)
            )

        expect(
            extra.sort(),
            'a served route the contract does not declare: add it to the contract, or to NON_CONTRACT_ROUTES if it is a page'
        ).toEqual([])
    })
})
