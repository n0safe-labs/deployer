import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    collectModuleRefs,
    compareLedger,
    findSourceViolations,
    formatLedger,
    parseLedger,
    runCheck,
    scanDbBoundary,
} from '../check-bff-db-boundary'

const tempDirs: string[] = []

function fixture(): string {
    const root = mkdtempSync(join(tmpdir(), 'bff-db-boundary-'))
    tempDirs.push(root)
    const bffSrc = join(root, 'apps/api/tier/bff/src')
    mkdirSync(bffSrc, { recursive: true })
    writeFileSync(join(bffSrc, 'main.ts'), 'export const main = 1\n')
    writeFileSync(join(bffSrc, 'bff.module.ts'), 'export const bff = 1\n')
    return root
}

function writeBff(root: string, rel: string, content: string): string {
    const path = join(root, 'apps/api/tier/bff/src', rel)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
    return path
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()
        if (dir) rmSync(dir, { recursive: true, force: true })
    }
})

describe('findSourceViolations', () => {
    it('ignores comments, string literals and type-only imports', () => {
        const source = `
// import { eq } from 'drizzle-orm'
/* DatabasePort storage(db) .db.execute */
const text = "import { x } from '@deployer/schema' storage(db)"
import type { Thing } from '@deployer/schema'
import { type Other } from '@deployer/schema/global/identity/auth'
export type { Third } from '@deployer/schema/global/identity/authz-epoch'
const t = \`storage( "\${text}" )\`
`
        expect(findSourceViolations(source)).toEqual([])
    })

    it('flags runtime DB imports, handles and calls', () => {
        const source = `
import { eq } from 'drizzle-orm'
import { users } from '@deployer/schema/global/identity/auth'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
export { x } from 'drizzle-orm/pg-core'
const port = DatabasePort
const run = () => storage(db)
const tx = () => databaseTransaction(db)
const raw = () => db.execute('select 1')
`
        const violations = findSourceViolations(source)
        expect(violations.map((v) => v.category)).toEqual([
            'database-port',
            'db-call',
            'drizzle-orm',
            'schema-runtime-import',
        ])
        const byCategory = new Map(violations.map((v) => [v.category, v]))
        expect(byCategory.get('drizzle-orm')).toEqual({
            category: 'drizzle-orm',
            count: 2,
            details: ['drizzle-orm', 'drizzle-orm/pg-core'],
        })
        expect(byCategory.get('schema-runtime-import')).toEqual({
            category: 'schema-runtime-import',
            count: 1,
            details: ['@deployer/schema/global/identity/auth'],
        })
        expect(byCategory.get('db-call')?.details).toEqual([
            '.db.execute',
            'databaseTransaction(',
            'storage(',
        ])
    })
})

describe('collectModuleRefs', () => {
    it('parses imports, reexports, dynamic imports and require', () => {
        const refs = collectModuleRefs(`
import { a } from './a'
import type { B } from './b'
export { c } from './c'
export type { D } from './d'
const e = import('./e')
const f = require('./f')
const g = typeof import('./g')
`)
        expect(
            refs.map((r) => ({
                specifier: r.specifier,
                kind: r.kind,
                typeOnly: r.typeOnly,
            }))
        ).toEqual([
            { specifier: './a', kind: 'import', typeOnly: false },
            { specifier: './b', kind: 'import', typeOnly: true },
            { specifier: './c', kind: 'reexport', typeOnly: false },
            { specifier: './d', kind: 'reexport', typeOnly: true },
            { specifier: './e', kind: 'dynamic', typeOnly: false },
            { specifier: './f', kind: 'require', typeOnly: false },
            { specifier: './g', kind: 'dynamic', typeOnly: true },
        ])
    })
})

describe('runCheck ratchet', () => {
    it('fails on a new violation not present in the ledger', () => {
        const root = fixture()
        const ledgerPath = join(root, 'ledger.json')
        expect(runCheck({ root, ledgerPath, write: true }).exitCode).toBe(0)

        writeBff(root, 'modules/bad.ts', "import { eq } from 'drizzle-orm'\n")
        const result = runCheck({ root, ledgerPath })
        expect(result.exitCode).toBe(1)
        expect(result.drift.newEntries.map((item) => item.key)).toEqual([
            'apps/api/tier/bff/src/modules/bad.ts#drizzle-orm',
        ])
        expect(result.drift.staleEntries).toEqual([])
    })

    it('fails on stale ledger entries so the ratchet must shrink', () => {
        const root = fixture()
        const ledgerPath = join(root, 'ledger.json')
        const badPath = writeBff(
            root,
            'modules/bad.ts',
            "import { eq } from 'drizzle-orm'\n"
        )
        expect(runCheck({ root, ledgerPath, write: true }).exitCode).toBe(0)

        rmSync(badPath)
        const stale = runCheck({ root, ledgerPath })
        expect(stale.exitCode).toBe(1)
        expect(stale.drift.newEntries).toEqual([])
        expect(stale.drift.staleEntries.map((item) => item.key)).toEqual([
            'apps/api/tier/bff/src/modules/bad.ts#drizzle-orm',
        ])

        const rewritten = runCheck({ root, ledgerPath, write: true })
        expect(rewritten.exitCode).toBe(0)
        expect(parseLedger(readFileSync(ledgerPath, 'utf8'))).toEqual({})
        expect(runCheck({ root, ledgerPath }).exitCode).toBe(0)
    })

    it('--write adds new violations, removes stale entries and stays deterministic', () => {
        const root = fixture()
        const ledgerPath = join(root, 'ledger.json')
        const oldBad = writeBff(
            root,
            'modules/old-bad.ts',
            "import { eq } from 'drizzle-orm'\n"
        )
        expect(runCheck({ root, ledgerPath, write: true }).exitCode).toBe(0)
        const firstWrite = readFileSync(ledgerPath, 'utf8')
        expect(firstWrite.endsWith('\n')).toBe(true)

        rmSync(oldBad)
        writeBff(
            root,
            'modules/new-bad.ts',
            "import { users } from '@deployer/schema/global/identity/auth'\n"
        )
        const drift = runCheck({ root, ledgerPath })
        expect(drift.exitCode).toBe(1)
        expect(drift.drift.newEntries).toHaveLength(1)
        expect(drift.drift.staleEntries).toHaveLength(1)

        expect(runCheck({ root, ledgerPath, write: true }).exitCode).toBe(0)
        const rewritten = parseLedger(readFileSync(ledgerPath, 'utf8'))
        expect(Object.keys(rewritten)).toEqual([
            'apps/api/tier/bff/src/modules/new-bad.ts#schema-runtime-import',
        ])
        expect(readFileSync(ledgerPath, 'utf8')).toBe(formatLedger(rewritten))
        expect(runCheck({ root, ledgerPath }).exitCode).toBe(0)
    })

    it('tracks a shrunk count as stale until the ledger is rewritten', () => {
        const root = fixture()
        const ledgerPath = join(root, 'ledger.json')
        writeBff(
            root,
            'modules/bad.ts',
            "import { eq } from 'drizzle-orm'\nconst x = () => storage(db)\n"
        )
        expect(runCheck({ root, ledgerPath, write: true }).exitCode).toBe(0)
        writeBff(root, 'modules/bad.ts', "import { eq } from 'drizzle-orm'\n")
        const result = runCheck({ root, ledgerPath })
        expect(result.exitCode).toBe(1)
        expect(result.drift.staleEntries.map((item) => item.key)).toEqual([
            'apps/api/tier/bff/src/modules/bad.ts#db-call',
        ])
    })
})

describe('scanDbBoundary closure', () => {
    it('scans runtime imports reachable through BFF aliases into shared', () => {
        const root = fixture()
        const sharedLegacy = join(
            root,
            'apps/api/shared/src/core/modules/legacy.ts'
        )
        mkdirSync(join(sharedLegacy, '..'), { recursive: true })
        writeFileSync(sharedLegacy, "import { sql } from 'drizzle-orm'\n")
        writeBff(
            root,
            'main.ts',
            "import '@/core/modules/legacy'\nexport const main = 1\n"
        )

        const scan = scanDbBoundary(root)
        expect(scan.closureFiles).toContain(
            'apps/api/shared/src/core/modules/legacy.ts'
        )
        expect(scan.ledger).toMatchObject({
            'apps/api/shared/src/core/modules/legacy.ts#drizzle-orm': {
                count: 1,
                details: ['drizzle-orm'],
            },
        })
        expect(scan.unresolved).toEqual([])
    })

    it('fails on unresolved relative imports in the closure', () => {
        const root = fixture()
        const ledgerPath = join(root, 'ledger.json')
        writeBff(
            root,
            'bff.module.ts',
            "import './does-not-exist'\nexport const bff = 1\n"
        )
        const result = runCheck({ root, ledgerPath, write: true })
        expect(result.exitCode).toBe(1)
        expect(result.scan.unresolved).toEqual([
            {
                file: 'apps/api/tier/bff/src/bff.module.ts',
                specifier: './does-not-exist',
                kind: 'import',
            },
        ])
        expect(result.text).toContain('unresolved')
    })

    it('ignores test files and does not follow type-only imports', () => {
        const root = fixture()
        const sharedTyped = join(
            root,
            'apps/api/shared/src/core/modules/typed.ts'
        )
        mkdirSync(join(sharedTyped, '..'), { recursive: true })
        writeFileSync(sharedTyped, "import { eq } from 'drizzle-orm'\n")
        writeBff(root, 'main.ts', "import type { T } from '@/core/modules/typed'\n")
        writeBff(
            root,
            'modules/bad.spec.ts',
            "import { eq } from 'drizzle-orm'\n"
        )

        const scan = scanDbBoundary(root)
        expect(scan.bffFiles).not.toContain(
            'apps/api/tier/bff/src/modules/bad.spec.ts'
        )
        expect(scan.closureFiles).not.toContain(
            'apps/api/shared/src/core/modules/typed.ts'
        )
        expect(scan.ledger).toEqual({})
    })

    it('resolves @deployer/shared exports from package.json', () => {
        const root = fixture()
        const sharedRoot = join(root, 'apps/api/shared')
        mkdirSync(sharedRoot, { recursive: true })
        writeFileSync(
            join(sharedRoot, 'package.json'),
            JSON.stringify({
                name: '@deployer/shared',
                exports: {
                    './core/*': { types: './src/core/*.ts', import: './src/core/*.ts' },
                },
            })
        )
        const legacy = join(sharedRoot, 'src/core/modules/legacy.ts')
        mkdirSync(join(legacy, '..'), { recursive: true })
        writeFileSync(legacy, "import { eq } from 'drizzle-orm'\n")
        writeBff(
            root,
            'main.ts',
            "import '@deployer/shared/core/modules/legacy'\n"
        )

        const scan = scanDbBoundary(root)
        expect(scan.unresolved).toEqual([])
        expect(scan.closureFiles).toContain(
            'apps/api/shared/src/core/modules/legacy.ts'
        )
        expect(Object.keys(scan.ledger)).toEqual([
            'apps/api/shared/src/core/modules/legacy.ts#drizzle-orm',
        ])
    })
})

describe('compareLedger and formatLedger', () => {
    it('reports added and removed details as new/stale', () => {
        const base = {
            'a.ts#db-call': {
                count: 1,
                details: ['storage('],
                reason: 'r',
            },
        }
        const current = {
            'a.ts#db-call': {
                count: 2,
                details: ['databaseTransaction(', 'storage('],
                reason: 'r',
            },
        }
        const drift = compareLedger(current, base)
        expect(drift.newEntries).toHaveLength(1)
        expect(drift.staleEntries).toHaveLength(0)
        expect(drift.newEntries[0]?.message).toContain('databaseTransaction(')
    })

    it('formats sorted deduplicated entries with a trailing newline', () => {
        const text = formatLedger({
            'b.ts#db-call': {
                count: 1,
                details: ['storage(', 'storage('],
                reason: 'r',
            },
            'a.ts#drizzle-orm': {
                count: 1,
                details: ['drizzle-orm'],
                reason: 'r',
            },
        })
        expect(text.indexOf('a.ts')).toBeLessThan(text.indexOf('b.ts'))
        expect(text).toContain('"details": [\n            "storage("\n        ]')
        expect(text.endsWith('\n')).toBe(true)
    })
})
