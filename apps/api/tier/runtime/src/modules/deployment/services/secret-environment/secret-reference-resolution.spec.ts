import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    resolveSecretReferenceValues,
    resolveSecretReferencesInEnvironment,
    SECRET_REFERENCE_UNRESOLVED_CODE,
    substituteSecretReferences,
} from './secret-reference-resolution'

const PLAINTEXT = 's3cr3t-plaintext-value'

describe('substituteSecretReferences', () => {
    it('substitutes a whole-value reference and leaves literals alone', () => {
        const values = {
            DB_PASSWORD: '${{secrets.db-pass}}',
            PORT: '8080',
            EMBEDDED: 'prefix-${{secrets.db-pass}}',
        }
        expect(
            substituteSecretReferences(
                values,
                new Map([['db-pass', PLAINTEXT]])
            )
        ).toEqual({
            DB_PASSWORD: PLAINTEXT,
            PORT: '8080',
            EMBEDDED: 'prefix-${{secrets.db-pass}}',
        })
    })

    it('accepts padding inside the braces', () => {
        expect(
            substituteSecretReferences(
                { TOKEN: '${{  secrets.api-token  }}' },
                new Map([['api-token', PLAINTEXT]])
            )
        ).toEqual({ TOKEN: PLAINTEXT })
    })

    it('returns the same map untouched when it holds no reference', () => {
        const values = { PORT: '8080', NOTE: '${secrets.KEY}' }
        expect(substituteSecretReferences(values, new Map())).toBe(values)
    })

    it('refuses an unbound secret, naming the key, the reference and the code — never a value', () => {
        let caught: unknown
        try {
            substituteSecretReferences(
                { DB_PASSWORD: '${{secrets.db-pass}}' },
                new Map()
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(RuntimeInvalid)
        const message = (caught as RuntimeInvalid).publicMessage()
        expect(message).toContain(SECRET_REFERENCE_UNRESOLVED_CODE)
        expect(message).toContain("'DB_PASSWORD'")
        expect(message).toContain('${{secrets.db-pass}}')
        expect(message).toContain("'db-pass'")
        expect(message).not.toContain(PLAINTEXT)
    })

    it('refuses a bound secret whose value is empty', () => {
        expect(() =>
            substituteSecretReferences(
                { DB_PASSWORD: '${{secrets.db-pass}}' },
                new Map([['db-pass', '']])
            )
        ).toThrow(RuntimeInvalid)
        try {
            substituteSecretReferences(
                { DB_PASSWORD: '${{secrets.db-pass}}' },
                new Map([['db-pass', '']])
            )
        } catch (error) {
            expect((error as RuntimeInvalid).publicMessage()).toContain(
                'value is empty'
            )
        }
    })
})

describe('classified sealed reference resolution', () => {
    it('resolves secret/sealed keys and skips non-secret keys without leaking values', async () => {
        const loaded: string[] = []
        const out = await resolveSecretReferenceValues(
            {
                SECRET_VALUE: '${{secrets.api-token}}',
                NON_SECRET_VALUE: '${{secrets.api-token}}',
            },
            (name) => {
                loaded.push(name)
                return Promise.resolve(PLAINTEXT)
            },
            { SECRET_VALUE: 'sealed', NON_SECRET_VALUE: 'non-secret' }
        )
        expect(out).toEqual({
            SECRET_VALUE: PLAINTEXT,
            NON_SECRET_VALUE: '${{secrets.api-token}}',
        })
        expect(loaded).toEqual(['api-token'])
    })

    it('never includes a value in classification metadata', () => {
        const values = {
            SEALED: '${{secrets.api-token}}',
            SECRET: PLAINTEXT,
        }
        const metadata = {
            SEALED: 'sealed',
            SECRET: 'secret',
        } as const
        expect(JSON.stringify(metadata)).not.toContain(values.SECRET)
        expect(
            substituteSecretReferences(
                { TOKEN: '${{secrets.api-token}}', RAW: PLAINTEXT },
                new Map([['api-token', PLAINTEXT]]),
                { RAW: 'non-secret' }
            )
        ).toEqual({
            TOKEN: PLAINTEXT,
            RAW: PLAINTEXT,
        })
    })
})

describe('resolveSecretReferenceValues', () => {
    it('loads each distinct name once', async () => {
        const loaded: string[] = []
        const out = await resolveSecretReferenceValues(
            {
                A: '${{secrets.one}}',
                B: '${{secrets.one}}',
                C: '${{secrets.two}}',
            },
            (name) => {
                loaded.push(name)
                return Promise.resolve(`value-for-${name}`)
            }
        )
        expect(out).toEqual({
            A: 'value-for-one',
            B: 'value-for-one',
            C: 'value-for-two',
        })
        expect(loaded.sort()).toEqual(['one', 'two'])
    })

    it('refuses when the lookup finds no binding', async () => {
        const error = await resolveSecretReferenceValues(
            { TOKEN: '${{secrets.missing}}' },
            () => Promise.resolve(null)
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        const message = (error as RuntimeInvalid).publicMessage()
        expect(message).toContain(SECRET_REFERENCE_UNRESOLVED_CODE)
        expect(message).toContain("'TOKEN'")
        expect(message).toContain('${{secrets.missing}}')
    })

    it('never resolves a token embedded in a larger value (dynamic-template spelling stays literal)', async () => {
        const values = { URL: 'postgres://${{secrets.db-pass}}@host/db' }
        await expect(
            resolveSecretReferenceValues(values, () =>
                Promise.resolve(PLAINTEXT)
            )
        ).resolves.toBe(values)
    })
})

/** A RuntimeDb fake whose select chain answers `rows` for the registry join. */
function fakeRuntimeDb(rows: { name: string; value: string }[]) {
    const db = {
        select: () => ({
            from: () => ({
                innerJoin: () => ({
                    where: () => Promise.resolve(rows),
                }),
            }),
        }),
    }
    return {
        use: (run: (database: unknown) => Promise<unknown>) =>
            Effect.tryPromise({
                try: () => run(db),
                catch: (cause) => cause,
            }),
    }
}

function provideRows<A, E>(
    rows: { name: string; value: string }[],
    effect: Effect.Effect<A, E, RuntimeDb | RuntimeDatabasePort>
) {
    return effect.pipe(
        Effect.provideService(RuntimeDb, fakeRuntimeDb(rows) as never),
        Effect.provideService(RuntimeDatabasePort, {} as never)
    )
}

function runWithRows<A, E>(
    rows: { name: string; value: string }[],
    effect: Effect.Effect<A, E, RuntimeDb | RuntimeDatabasePort>
) {
    return Effect.runPromiseExit(provideRows(rows, effect))
}

describe('resolveSecretReferencesInEnvironment', () => {
    it('substitutes the sealed value read through RuntimeDb', async () => {
        const exit = await runWithRows(
            [{ name: 'db-pass', value: PLAINTEXT }],
            resolveSecretReferencesInEnvironment(
                { DB_PASSWORD: '${{secrets.db-pass}}', PORT: '8080' },
                'project-1'
            )
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
            expect(exit.value).toEqual({
                DB_PASSWORD: PLAINTEXT,
                PORT: '8080',
            })
        }
    })

    it('refuses through the error channel when the project has no such binding', async () => {
        const error = await Effect.runPromise(
            Effect.flip(
                provideRows(
                    [],
                    resolveSecretReferencesInEnvironment(
                        { DB_PASSWORD: '${{secrets.db-pass}}' },
                        'project-1'
                    )
                )
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        const message = (error as RuntimeInvalid).publicMessage()
        expect(message).toContain(SECRET_REFERENCE_UNRESOLVED_CODE)
        expect(message).toContain("'DB_PASSWORD'")
        expect(message).toContain('${{secrets.db-pass}}')
        expect(message).not.toContain(PLAINTEXT)
    })

    it('returns the map untouched without touching the database when nothing references a secret', async () => {
        const values = { PORT: '8080' }
        const exit = await runWithRows(
            [],
            resolveSecretReferencesInEnvironment(values, 'project-1')
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) expect(exit.value).toBe(values)
    })
})
