import { describe, expect, it } from 'vitest'

import {
    DATABASE_ENGINES,
    databaseCapabilityRefusal,
    databaseEngineCapabilities,
    supportsDatabaseCapability,
    type DatabaseEngineCapability,
} from './engine-capabilities.rules'

describe('managed database engine capability matrix', () => {
    it('covers every managed engine explicitly', () => {
        expect(DATABASE_ENGINES).toEqual([
            'postgres',
            'mysql',
            'mariadb',
            'mongodb',
            'redis',
        ])
        for (const engine of DATABASE_ENGINES) {
            expect(
                Object.keys(databaseEngineCapabilities(engine)).sort()
            ).toEqual(
                [
                    'backup',
                    'branch',
                    'branchBackup',
                    'branchLive',
                    'branchPitr',
                    'drill',
                    'ha',
                    'import',
                    'pitr',
                    'restore',
                ].sort()
            )
        }
    })

    it('declares the real engine support per capability', () => {
        for (const engine of [
            'postgres',
            'mysql',
            'mariadb',
            'mongodb',
        ] as const) {
            for (const capability of [
                'backup',
                'restore',
                'drill',
                'import',
                'branch',
                'branchLive',
                'branchBackup',
            ] as const) {
                expect(supportsDatabaseCapability(engine, capability)).toBe(
                    true
                )
            }
            expect(supportsDatabaseCapability(engine, 'ha')).toBe(
                engine === 'postgres'
            )
            expect(supportsDatabaseCapability(engine, 'pitr')).toBe(
                engine === 'postgres'
            )
            expect(supportsDatabaseCapability(engine, 'branchPitr')).toBe(false)
        }
        expect(supportsDatabaseCapability('redis', 'backup')).toBe(true)
        for (const capability of [
            'restore',
            'drill',
            'import',
            'ha',
            'pitr',
            'branch',
        ] as const) {
            expect(supportsDatabaseCapability('redis', capability)).toBe(false)
        }
    })

    it('returns typed refusals naming engine and capability', () => {
        const restore = databaseCapabilityRefusal('redis', 'restore')
        expect(restore).toMatchObject({ code: 'restore_unsupported' })
        expect(restore?.reason).toContain('redis')
        expect(restore?.reason).toContain('restore')

        const ha = databaseCapabilityRefusal('mysql', 'ha')
        expect(ha).toMatchObject({ code: 'engine_unsupported' })
        expect(ha?.reason).toContain('mysql')
        expect(ha?.reason).toContain('high availability')

        const pitr = databaseCapabilityRefusal('mongodb', 'pitr')
        expect(pitr).toMatchObject({ code: 'engine_unsupported' })
        expect(pitr?.reason).toContain('mongodb')
        expect(pitr?.reason).toContain('point-in-time')

        const branch = databaseCapabilityRefusal('redis', 'branch')
        expect(branch).toMatchObject({ code: 'engine_unsupported' })
        expect(branch?.reason).toContain('redis')
        expect(branch?.reason).toContain('branch')
    })

    it('returns null for every supported pair and never invents a capability', () => {
        const capabilities: readonly DatabaseEngineCapability[] = [
            'backup',
            'restore',
            'drill',
            'import',
            'ha',
            'pitr',
            'branch',
            'branchLive',
            'branchBackup',
            'branchPitr',
        ]
        for (const engine of DATABASE_ENGINES) {
            for (const capability of capabilities) {
                const refusal = databaseCapabilityRefusal(engine, capability)
                expect(refusal === null).toBe(
                    supportsDatabaseCapability(engine, capability)
                )
            }
        }
    })
})
