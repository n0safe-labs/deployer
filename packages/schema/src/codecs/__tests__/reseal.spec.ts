import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The reseal sweep upgrades legacy ciphertext to the sealed form (SEC-016). What must hold:
 * it finds EVERY encrypted column by probing (no hand-kept list), it never overwrites a row
 * another writer changed, it never leaks a value into its report, and it is idempotent.
 *
 * Like the codec spec, each case starts from a genuinely unconfigured registry
 * (`vi.resetModules` + dynamic import) because the registry is module-level state.
 */

const LEGACY_KEY = Buffer.from('a'.repeat(64), 'hex')

type Modules = {
    codec: typeof import('../codec-registry')
    reseal: typeof import('../reseal')
}

async function fresh(): Promise<Modules> {
    vi.resetModules()
    const codec = await import('../codec-registry')
    const reseal = await import('../reseal')
    return { codec, reseal }
}

/** A deterministic sealer: the sweep's routing is under test here, not the crypto. */
const sealer = {
    seal: (plaintext: string) =>
        `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
    open: (stored: string) =>
        Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString('utf8'),
}

/** In-memory `ResealStore` over rows keyed by id, honouring the same contract as the SQL one. */
function memoryStore(
    rows: Map<string, string>,
    hooks: { beforeReplace?: (id: string) => void } = {}
) {
    const unsealed = ([, value]: [string, string]) =>
        value !== '' && !value.startsWith('enc:v1:')
    return {
        rows,
        replaceCalls: [] as string[],
        readUnsealed: (_t: unknown, afterId: string | null, limit: number) =>
            Promise.resolve(
                [...rows.entries()]
                    .filter(unsealed)
                    .filter(([id]) => afterId === null || id > afterId)
                    .sort(([a], [b]) => (a < b ? -1 : 1))
                    .slice(0, limit)
                    .map(([id, value]) => ({ id, value }))
            ),
        replace: function (
            this: { replaceCalls: string[] },
            _t: unknown,
            id: string,
            expected: string,
            next: string
        ) {
            this.replaceCalls.push(id)
            hooks.beforeReplace?.(id)
            if (rows.get(id) !== expected) return Promise.resolve(false)
            rows.set(id, next)
            return Promise.resolve(true)
        },
        countUnsealed: () =>
            Promise.resolve([...rows.entries()].filter(unsealed).length),
        countByKey: () => {
            const counts: Record<string, number> = {}
            for (const value of rows.values()) {
                if (value === '') continue
                const key = value.startsWith('enc:v1:')
                    ? (/"kid":"([^"]+)"/.exec(value)?.[1] ?? 'sealed-unknown')
                    : value.split(':').length === 4
                      ? 'legacy'
                      : 'plaintext'
                counts[key] = (counts[key] ?? 0) + 1
            }
            return Promise.resolve(counts)
        },
        readNotUnderKey: (
            _t: unknown,
            kid: string,
            afterId: string | null,
            limit: number
        ) =>
            Promise.resolve(
                [...rows.entries()]
                    .filter(
                        ([, value]) =>
                            value !== '' && !value.includes(`"kid":"${kid}"`)
                    )
                    .filter(([id]) => afterId === null || id > afterId)
                    .sort(([a], [b]) => (a < b ? -1 : 1))
                    .slice(0, limit)
                    .map(([id, value]) => ({ id, value }))
            ),
    }
}

const target = { table: 'secrets', column: 'token', primaryKey: 'id' } as const

describe('findEncryptedColumns', () => {
    it('finds encrypted text columns by probing, and nothing else', async () => {
        const { codec, reseal } = await fresh()
        codec.configureSchemaCodecs({
            encryption: { resolveKey: () => LEGACY_KEY },
            sealing: sealer,
        })
        const secrets = pgTable('secrets', {
            id: text('id').primaryKey(),
            token: codec.encryptedText('token').notNull(),
            label: text('label'),
        })
        const other = pgTable('dns', {
            id: text('id').primaryKey(),
            credentials: codec.encryptedText('credentials'),
        })
        const plain = pgTable('plain', {
            id: text('id').primaryKey(),
            name: text('name'),
        })

        const { targets, skipped } = reseal.findEncryptedColumns({
            secrets,
            other,
            plain,
            notATable: 42,
        })

        expect(targets).toEqual([
            { table: 'secrets', column: 'token', primaryKey: 'id' },
            { table: 'dns', column: 'credentials', primaryKey: 'id' },
        ])
        expect(skipped).toEqual([])
    })

    it('de-duplicates a table that several service schemas declare under the same name', async () => {
        const { codec, reseal } = await fresh()
        codec.configureSchemaCodecs({ sealing: sealer })
        const a = pgTable('github_providers', {
            id: text('id').primaryKey(),
            secret: codec.encryptedText('secret'),
        })
        const b = pgTable('github_providers', {
            id: text('id').primaryKey(),
            secret: codec.encryptedText('secret'),
        })

        expect(reseal.findEncryptedColumns({ a, b }).targets).toHaveLength(1)
    })

    it('skips, and reports, an encrypted column on a table without exactly one primary key column', async () => {
        const { codec, reseal } = await fresh()
        codec.configureSchemaCodecs({ sealing: sealer })
        const composite = pgTable(
            'composite',
            {
                a: text('a'),
                b: text('b'),
                secret: codec.encryptedText('secret'),
            },
            (t) => [primaryKey({ columns: [t.a, t.b] })]
        )

        const { targets, skipped } = reseal.findEncryptedColumns({ composite })

        expect(targets).toEqual([])
        expect(skipped).toEqual([
            {
                table: 'composite',
                column: 'secret',
                reason: 'needs exactly one primary key column',
            },
        ])
    })

    it('ignores a custom text column whose codec is not configured instead of crashing', async () => {
        const { codec, reseal } = await fresh()
        // Nothing configured: probing throws inside the codec, which must be tolerated.
        const secrets = pgTable('secrets', {
            id: text('id').primaryKey(),
            token: codec.encryptedText('token'),
        })

        expect(reseal.findEncryptedColumns({ secrets }).targets).toEqual([])
    })
})

describe('resealEncryptedColumns', () => {
    let m: Modules
    let legacy: (plaintext: string) => string

    beforeEach(async () => {
        m = await fresh()
        m.codec.configureEncryption({ resolveKey: () => LEGACY_KEY })
        const encrypt = m.codec.encryptSecret // no sealer yet: legacy form
        legacy = (plaintext) => encrypt(plaintext)
    })

    const seeded = () =>
        new Map([
            ['1', legacy('alpha')],
            ['2', legacy('beta')],
            ['3', ''], // empty: never touched
            ['4', legacy('gamma')],
        ])

    it('dry-run reports what would change and writes nothing', async () => {
        const store = memoryStore(seeded())
        const before = new Map(store.rows)
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: true,
        })

        expect(store.rows).toEqual(before)
        expect(store.replaceCalls).toEqual([])
        expect(report.totalRemaining).toBe(3)
        expect(report.columns[0]).toMatchObject({
            scanned: 3,
            resealed: 0,
            remaining: 3,
        })
    })

    it('re-encrypts every legacy row, preserves the plaintext, and ends with zero remaining', async () => {
        const store = memoryStore(seeded())
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
        })

        expect(report.columns[0]).toMatchObject({
            scanned: 3,
            resealed: 3,
            remaining: 0,
            conflicts: 0,
        })
        expect(report.totalRemaining).toBe(0)
        expect(m.codec.decryptSecret(store.rows.get('1') ?? '')).toBe('alpha')
        expect(m.codec.decryptSecret(store.rows.get('4') ?? '')).toBe('gamma')
        expect(store.rows.get('3')).toBe('')
        for (const id of ['1', '2', '4'])
            expect(m.codec.isSealedValue(store.rows.get(id) ?? '')).toBe(true)
    })

    it('is idempotent: a second run changes nothing', async () => {
        const store = memoryStore(seeded())
        m.codec.configureSealing(sealer)
        await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
        })
        const after = new Map(store.rows)
        store.replaceCalls.length = 0

        const second = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
        })

        expect(store.rows).toEqual(after)
        expect(store.replaceCalls).toEqual([])
        expect(second.columns[0]).toMatchObject({
            scanned: 0,
            resealed: 0,
            remaining: 0,
        })
    })

    it('pages through the table in batches', async () => {
        const rows = new Map(
            Array.from(
                { length: 7 },
                (_, i) => [String(i + 1), legacy(`v${String(i)}`)] as const
            )
        )
        const store = memoryStore(rows)
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
            batchSize: 2,
        })

        expect(report.columns[0]).toMatchObject({
            scanned: 7,
            resealed: 7,
            remaining: 0,
        })
    })

    it('never overwrites a row another writer changed after it was read, and a re-run picks it up', async () => {
        const rows = seeded()
        // Produced BEFORE the sealer is configured, so the "other writer" really leaves a legacy value behind.
        const changedConcurrently = legacy('changed-concurrently')
        const store = memoryStore(rows, {
            beforeReplace: (id) => {
                if (id === '2') rows.set('2', changedConcurrently)
            },
        })
        m.codec.configureSealing(sealer)

        const first = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
        })
        expect(first.columns[0]).toMatchObject({
            resealed: 2,
            conflicts: 1,
            remaining: 1,
        })

        const second = await m.reseal.resealEncryptedColumns(
            memoryStore(rows),
            [target],
            { dryRun: false }
        )
        expect(second.totalRemaining).toBe(0)
        expect(m.codec.decryptSecret(rows.get('2') ?? '')).toBe(
            'changed-concurrently'
        )
    })

    it('reports, and leaves untouched, rows it cannot decrypt', async () => {
        const rows = seeded()
        rows.set(
            '2',
            `${'0'.repeat(64)}:${'0'.repeat(32)}:${'0'.repeat(32)}:deadbeef`
        ) // legacy shape, wrong key
        const store = memoryStore(rows)
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(store, [target], {
            dryRun: false,
        })

        expect(report.columns[0]).toMatchObject({
            failed: ['2'],
            resealed: 2,
            remaining: 1,
        })
        expect(report.totalRemaining).toBe(1)
        expect(rows.get('2')).toContain('deadbeef')
    })

    it('reports plaintext rows as unrecognised by default and seals them only on request', async () => {
        const rows = new Map([
            ['1', 'plaintext-secret'],
            ['2', legacy('legacy-secret')],
        ])
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(
            memoryStore(rows),
            [target],
            { dryRun: false }
        )
        expect(report.columns[0]).toMatchObject({
            unrecognised: ['1'],
            resealed: 1,
            remaining: 1,
        })
        expect(rows.get('1')).toBe('plaintext-secret')

        const sealed = await m.reseal.resealEncryptedColumns(
            memoryStore(rows),
            [target],
            { dryRun: false, sealPlaintext: true }
        )
        expect(sealed.totalRemaining).toBe(0)
        expect(m.codec.decryptSecret(rows.get('1') ?? '')).toBe(
            'plaintext-secret'
        )
    })

    it('seals URL-shaped plaintext instead of mistaking its segments for ciphertext (ARCH-013)', async () => {
        // The retired `backfill-env-secrets` used a "four `:`-segments" heuristic
        // and therefore SKIPPED a plaintext database URL — then every read threw.
        // The explicit `enc:v1:` marker is the whole fix; this pins it.
        const url = 'postgres://user:pass@db.internal:5432/app'
        const rows = new Map([['1', url]])
        m.codec.configureSealing(sealer)

        const report = await m.reseal.resealEncryptedColumns(
            memoryStore(rows),
            [target],
            { dryRun: false }
        )
        expect(report.columns[0]).toMatchObject({
            unrecognised: ['1'],
            resealed: 0,
        })
        expect(rows.get('1')).toBe(url)

        const sealed = await m.reseal.resealEncryptedColumns(
            memoryStore(rows),
            [target],
            { dryRun: false, sealPlaintext: true }
        )
        expect(sealed.totalRemaining).toBe(0)
        expect(rows.get('1')).toMatch(/^enc:v1:/)
        expect(m.codec.decryptSecret(rows.get('1') ?? '')).toBe(url)
    })

    it('refuses to run when no sealing codec is configured (it would upgrade nothing)', async () => {
        const store = memoryStore(seeded())

        await expect(
            m.reseal.resealEncryptedColumns(store, [target], { dryRun: false })
        ).rejects.toThrow(/sealing codec is not configured/)
        expect(store.replaceCalls).toEqual([])
    })

    it('never puts a plaintext or ciphertext value in the report', async () => {
        const rows = seeded()
        rows.set('9', 'plaintext-secret')
        const original = new Map(rows)
        m.codec.configureSealing(sealer)

        const report = JSON.stringify(
            await m.reseal.resealEncryptedColumns(memoryStore(rows), [target], {
                dryRun: false,
            })
        )

        for (const value of [...original.values(), 'alpha', 'beta', 'gamma']) {
            if (value !== '') expect(report).not.toContain(value)
        }
    })
})

describe('PgResealStore: counting by key (SEC-101)', () => {
    const calls: { text: string; params: readonly unknown[] | undefined }[] = []
    const respond = (rows: Record<string, unknown>[]) => ({
        query: (text: string, params?: readonly unknown[]) => {
            calls.push({ text, params })
            return Promise.resolve({ rows })
        },
    })

    it('groups by key id in SQL and reads counts, never values', async () => {
        const { reseal } = await fresh()
        const store = new reseal.PgResealStore(
            respond([
                { key: 'column:1', n: 3 },
                { key: 'legacy', n: 1 },
            ])
        )

        expect(await store.countByKey(target)).toEqual({
            'column:1': 3,
            legacy: 1,
        })
        expect(calls.at(-1)?.text).toContain('GROUP BY 1')
        expect(calls.at(-1)?.text).not.toMatch(/SELECT\s+"token"/)
    })

    it('passes the key id as a parameter, not into the SQL text', async () => {
        const { reseal } = await fresh()
        const store = new reseal.PgResealStore(respond([]))

        await store.readNotUnderKey(target, 'column:2', null, 10)

        expect(calls.at(-1)?.params).toEqual([null, 10, 'column:2'])
        expect(calls.at(-1)?.text).not.toContain('column:2')
    })
})

describe('PgResealStore', () => {
    const calls: { text: string; params: readonly unknown[] | undefined }[] = []
    const respond = (rows: Record<string, unknown>[]) => ({
        query: (text: string, params?: readonly unknown[]) => {
            calls.push({ text, params })
            return Promise.resolve({ rows })
        },
    })

    beforeEach(() => {
        calls.length = 0
    })

    it('reads unsealed rows with keyset pagination on the text form of the primary key', async () => {
        const { reseal } = await fresh()
        const store = new reseal.PgResealStore(
            respond([{ id: 'a', value: 'x:y:z:w' }])
        )

        const rows = await store.readUnsealed(target, 'prev', 50)

        expect(rows).toEqual([{ id: 'a', value: 'x:y:z:w' }])
        expect(calls[0]?.params).toEqual(['prev', 50])
        expect(calls[0]?.text).toBe(
            `SELECT "id"::text AS id, "token" AS value FROM "secrets" ` +
                `WHERE "token" IS NOT NULL AND "token" <> '' AND "token" NOT LIKE 'enc:v1:%' ` +
                `AND ($1::text IS NULL OR "id"::text > $1::text) ORDER BY "id"::text LIMIT $2`
        )
    })

    it('replaces with a compare-and-set on the value that was read', async () => {
        const { reseal } = await fresh()
        const won = new reseal.PgResealStore(respond([{ ok: 1 }]))
        const lost = new reseal.PgResealStore(respond([]))

        expect(await won.replace(target, '7', 'old', 'new')).toBe(true)
        expect(await lost.replace(target, '7', 'old', 'new')).toBe(false)
        expect(calls[0]?.params).toEqual(['new', '7', 'old'])
        expect(calls[0]?.text).toBe(
            `UPDATE "secrets" SET "token" = $1 WHERE "id"::text = $2 AND "token" = $3 RETURNING 1 AS ok`
        )
    })

    it('counts unsealed rows and qualifies the table with its SQL schema, quoting identifiers', async () => {
        const { reseal } = await fresh()
        const store = new reseal.PgResealStore(respond([{ n: 3 }]))

        const n = await store.countUnsealed({
            schema: 'app',
            table: 'we"ird',
            column: 'c',
            primaryKey: 'id',
        })

        expect(n).toBe(3)
        expect(calls[0]?.text).toContain('FROM "app"."we""ird"')
    })
})

/** A sealer that writes under whichever key id is current and opens any: what a ring with an earlier generation does. */
function ringSealer() {
    const state = { current: 'column:1' }
    return {
        state,
        sealer: {
            seal: (plaintext: string) =>
                `enc:v1:${JSON.stringify({ v: 1, kid: state.current, d: Buffer.from(plaintext).toString('base64') })}`,
            open: (stored: string) =>
                Buffer.from(
                    (
                        JSON.parse(stored.slice('enc:v1:'.length)) as {
                            d: string
                        }
                    ).d,
                    'base64'
                ).toString('utf8'),
        },
    }
}

describe('countStoredKeys and rewriteToKey: moving rows to the current generation (SEC-101)', () => {
    let m: Modules
    let ring: ReturnType<typeof ringSealer>

    beforeEach(async () => {
        m = await fresh()
        ring = ringSealer()
        m.codec.configureSchemaCodecs({
            encryption: { resolveKey: () => LEGACY_KEY },
            sealing: ring.sealer,
        })
    })

    /** Three rows sealed under generation 1; then the ring rotates to 2. */
    const rotated = () => {
        const rows = new Map<string, string>()
        for (const [id, text] of [
            ['1', 'alpha'],
            ['2', 'beta'],
            ['3', 'gamma'],
        ] as const) {
            rows.set(id, m.codec.encryptSecret(text))
        }
        rows.set('4', '')
        ring.state.current = 'column:2'
        rows.set('5', m.codec.encryptSecret('delta'))
        return rows
    }

    it('counts the values under each key, and never reads one', async () => {
        const report = await m.reseal.countStoredKeys(memoryStore(rotated()), [
            target,
        ])

        expect(report.totals).toEqual({ 'column:1': 3, 'column:2': 1 })
        expect(report.columns[0]).toMatchObject({
            table: 'secrets',
            byKey: { 'column:1': 3, 'column:2': 1 },
        })
    })

    it('rewrites every row not under the current key, keeps the plaintext, and ends with nothing remaining', async () => {
        const store = memoryStore(rotated())

        const report = await m.reseal.rewriteToKey(store, [target], {
            kid: 'column:2',
            dryRun: false,
        })

        expect(report.remaining).toBe(0)
        expect(report.columns[0]).toMatchObject({
            scanned: 3,
            rewritten: 3,
            failed: [],
            conflicts: 0,
        })
        expect(
            (await m.reseal.countStoredKeys(store, [target])).totals
        ).toEqual({ 'column:2': 4 })
        expect(m.codec.decryptSecret(store.rows.get('1') ?? '')).toBe('alpha')
    })

    it('a dry run changes nothing and still reports what is left', async () => {
        const store = memoryStore(rotated())
        const before = new Map(store.rows)

        const report = await m.reseal.rewriteToKey(store, [target], {
            kid: 'column:2',
            dryRun: true,
        })

        expect(store.rows).toEqual(before)
        expect(report.remaining).toBe(3)
    })

    it('never overwrites a row another writer changed, and a re-run picks it up', async () => {
        const rows = rotated()
        const store = memoryStore(rows, {
            beforeReplace: (id) => {
                if (id === '2') rows.set('2', m.codec.encryptSecret('changed'))
            },
        })

        const first = await m.reseal.rewriteToKey(store, [target], {
            kid: 'column:2',
            dryRun: false,
        })
        expect(first.columns[0]?.conflicts).toBe(1)

        // The concurrent writer sealed under the current key already, so nothing is left for the re-run.
        const second = await m.reseal.rewriteToKey(store, [target], {
            kid: 'column:2',
            dryRun: false,
        })
        expect(second.remaining).toBe(0)
    })

    it('leaves a row it cannot open and says which', async () => {
        const rows = rotated()
        rows.set('1', 'enc:v1:{not json')
        const report = await m.reseal.rewriteToKey(
            memoryStore(rows),
            [target],
            { kid: 'column:2', dryRun: false }
        )

        expect(report.columns[0]?.failed).toEqual(['1'])
        expect(report.remaining).toBeGreaterThan(0)
    })

    it('refuses a key id that is not one, and a codec that would not seal under it', async () => {
        await expect(
            m.reseal.rewriteToKey(memoryStore(rotated()), [target], {
                kid: "column:1' OR 1=1",
                dryRun: false,
            })
        ).rejects.toThrow('not a key id')
        await expect(
            m.reseal.rewriteToKey(memoryStore(rotated()), [target], {
                kid: 'column:9',
                dryRun: false,
            })
        ).rejects.toThrow('does not seal under column:9')
    })
})

describe('jsonb env columns (PROJ-020)', () => {
    it('finds an encryptedJson column by probing and marks it as jsonb', async () => {
        const { codec, reseal } = await fresh()
        codec.configureSchemaCodecs({ sealing: sealer })
        const table = pgTable('services_probe', {
            id: text('id').primaryKey(),
            environmentVariables: codec
                .encryptedJson('environment_variables')
                .$type<Record<string, string>>(),
        })

        expect(reseal.findEncryptedColumns({ table }).targets).toEqual([
            {
                table: 'services_probe',
                column: 'environment_variables',
                primaryKey: 'id',
                type: 'jsonb',
            },
        ])
    })

    it('treats an unsealed jsonb row as plaintext, never as legacy ciphertext', async () => {
        const { codec, reseal } = await fresh()
        codec.configureSchemaCodecs({ sealing: sealer })
        // A pre-codec row: one jsonb OBJECT, rendered to text by the store.
        const plain = JSON.stringify({ A: '1', B: '2' })
        const store = {
            readUnsealed: (_t: unknown, afterId: string | null) =>
                Promise.resolve(
                    afterId === null ? [{ id: '1', value: plain }] : []
                ),
            replace: () => Promise.resolve(true),
            countUnsealed: () => Promise.resolve(0),
            countByKey: () => Promise.resolve({}),
            readNotUnderKey: () => Promise.resolve([]),
        }

        const report = await reseal.resealEncryptedColumns(
            store,
            [
                {
                    table: 'services',
                    column: 'environment_variables',
                    primaryKey: 'id',
                    type: 'jsonb' as const,
                },
            ],
            { dryRun: true, sealPlaintext: true }
        )

        // `plain` splits into four ':' parts only by accident; a jsonb column
        // must never decode a JSON object as the old hex ciphertext.
        expect(report.columns[0]?.unrecognised).toEqual([])
        expect(report.columns[0]?.scanned).toBe(1)
    })

    it('reads and writes a jsonb target through #>> and to_jsonb', async () => {
        const { reseal } = await fresh()
        const queries: string[] = []
        const store = new reseal.PgResealStore({
            query: (text: string) => {
                queries.push(text)
                return Promise.resolve({ rows: [] })
            },
        })
        const target = {
            table: 'services',
            column: 'environment_variables',
            primaryKey: 'id',
            type: 'jsonb' as const,
        }

        await store.readUnsealed(target, null, 10)
        await store.replace(target, '1', 'old', 'new')

        expect(queries[0]).toContain(`("environment_variables" #>> '{}')`)
        expect(queries[1]).toContain(
            `SET "environment_variables" = to_jsonb($1::text)`
        )
        expect(queries[1]).toContain(`("environment_variables" #>> '{}') = $3`)
    })
})
