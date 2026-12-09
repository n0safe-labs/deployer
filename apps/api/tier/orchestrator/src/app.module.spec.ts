import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'

/**
 * The one property that matters at boot: the graph resolves WITHOUT Postgres or
 * auth. Every dependency this module pulls would otherwise be available only on a
 * node that is already configured, which is the wrong order — this app is what
 * decides that.
 *
 * The module is imported dynamically on purpose: `EnvModule` validates the
 * environment when the module class is created, so `NODE_LOCAL_DB_PATH` (whose
 * default is the container's `/app/data`) has to be set before that import runs.
 */
describe('OrchestratorServiceModule', () => {
    const previous = {
        db: process.env.NODE_LOCAL_DB_PATH,
        state: process.env.ORCHESTRATOR_STATE_PATH,
        platform: process.env.ORCHESTRATOR_RUNS_PLATFORM,
    }
    let dir = ''

    beforeAll(() => {
        dir = mkdtempSync(join(tmpdir(), 'orchestrator-boot-'))
        process.env.NODE_LOCAL_DB_PATH = join(dir, 'local.db')
        process.env.ORCHESTRATOR_STATE_PATH = join(dir, 'state.json')
        // The platform boot module (migrations + supervisors) is deliberately
        // excluded here: its supervisors converge services through the engine,
        // and this spec proves the DECISION graph needs neither Postgres nor the
        // engine. Its own wiring is covered by its module specs.
        process.env.ORCHESTRATOR_RUNS_PLATFORM = 'false'
    })

    afterAll(() => {
        for (const [key, value] of [
            ['NODE_LOCAL_DB_PATH', previous.db],
            ['ORCHESTRATOR_STATE_PATH', previous.state],
            ['ORCHESTRATOR_RUNS_PLATFORM', previous.platform],
        ] as const) {
            // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- restoring arbitrary saved keys
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    })

    it('compiles and initialises with no engine, no auth and no database', async () => {
        const { OrchestratorServiceModule } = await import('./app.module')

        // A boot is not an onboarding session. Nothing may touch the engine until
        // `SetupSessionService.start()` is called, so any property read here is a
        // leak of module-init work back into boot.
        const called: string[] = []
        const docker = new Proxy({} as DockerEngineShape, {
            get(_target, property) {
                // `await` (and Nest's provider plumbing) probes these; answering
                // them would turn the fake into a thenable and hang the boot.
                if (
                    property === 'then' ||
                    property === 'catch' ||
                    property === 'finally' ||
                    property === 'beforeApplicationShutdown' ||
                    // Nest probes every provider value for lifecycle hooks; a
                    // fake that answers them would be called by the framework.
                    (typeof property === 'string' && /^on[A-Z]/.test(property))
                ) {
                    return undefined
                }
                // Nest 12's `DiscoverableMetaHostCollection` resolves the
                // metatype of `useValue` providers from `instance.constructor`
                // (their wrapper has no metatype) to look up discoverable
                // decorator metadata. That is a framework probe of the value's
                // identity, not an engine call: answer it like a plain object
                // and keep failing on every real method read.
                if (property === 'constructor') return Object
                const name = String(property)
                called.push(name)
                return () => {
                    throw new Error(
                        `DockerEngine.${name}() was called during boot`
                    )
                }
            },
        })

        const moduleRef = await Test.createTestingModule({
            imports: [OrchestratorServiceModule],
        })
            .overrideProvider(DockerEngine)
            .useValue(docker)
            .compile()

        // `init` runs the lifecycle hooks, which is where the local database
        // migrates its own schema — the same order `bootstrapApiServer` gives it.
        await moduleRef.init()

        expect(called).toEqual([])
        await moduleRef.close()
        // The unit project's budget is sized for a pure in-memory spec; this one
        // migrates a real SQLite file and resolves the whole graph, and under the
        // full suite's parallel load that legitimately exceeds the default.
    }, 180_000)
})
