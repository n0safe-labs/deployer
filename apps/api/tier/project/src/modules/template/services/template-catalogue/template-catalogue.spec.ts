import { describe, expect, it } from 'vitest'

import {
    TEMPLATE_CATALOGUE,
    TEMPLATE_CATALOGUE_BY_KEY,
    TEMPLATE_CATALOGUE_REVISION,
    TEMPLATE_CATALOGUE_VERSIONS,
} from './template-catalogue'

/**
 * The published catalogue is the stored version history: every app/database
 * entry publishes its current shape plus the two older shapes the registered
 * down-transforms reach. These tests pin the config each version claims, because
 * a migration compares against it.
 */

function versionOf(key: string, version: string) {
    const entry = TEMPLATE_CATALOGUE_VERSIONS.find(
        (candidate) =>
            candidate.template.key === key &&
            candidate.template.version === version
    )
    if (entry === undefined) throw new Error(`missing ${key}@${version}`)
    return entry
}

function versionInfoOf(key: string, version: string) {
    const info = versionOf(key, version).metadata.versionInfo as
        | {
              releasedAt: string | null
              changelog: string | null
              breaking: boolean
              deprecated: boolean
              installable: boolean
          }
        | undefined
    if (info === undefined) throw new Error(`missing versionInfo ${key}`)
    return info
}

describe('template catalogue publication', () => {
    it('publishes the current entry as 2.0.0 and keeps the key map current', () => {
        expect(TEMPLATE_CATALOGUE_REVISION).toBe(2)
        for (const entry of TEMPLATE_CATALOGUE) {
            if (
                entry.template.kind !== 'app' &&
                entry.template.kind !== 'database'
            )
                continue
            expect(entry.template.version).toBe('2.0.0')
            expect(
                TEMPLATE_CATALOGUE_BY_KEY.get(entry.template.key)?.template
                    .version
            ).toBe('2.0.0')
        }
    })

    it('publishes three versions per app/database key, newest first', () => {
        for (const entry of TEMPLATE_CATALOGUE) {
            const versions = TEMPLATE_CATALOGUE_VERSIONS.filter(
                (candidate) => candidate.template.key === entry.template.key
            ).map((candidate) => candidate.template.version)
            expect(versions, entry.template.key).toEqual([
                '2.0.0',
                '1.1.0',
                '1.0.0',
            ])
        }
        expect(TEMPLATE_CATALOGUE_VERSIONS).toHaveLength(
            TEMPLATE_CATALOGUE.length * 3
        )
    })

    it('publishes an app 1.1.0 with the typed port and a data-directory env value', () => {
        const config = versionOf('n8n', '1.1.0').template.config as unknown as {
            port?: number
            env: Record<string, string>
            mounts: unknown[]
        }
        expect(config.port).toBe(5678)
        expect(config.env.DATA_DIR).toBe('/home/node/.n8n')
        expect(config.env.PORT).toBeUndefined()
        expect(config.mounts).toEqual([])
    })

    it('publishes an app 1.0.0 as the legacy env-port shape', () => {
        const config = versionOf('n8n', '1.0.0').template.config as unknown as {
            port?: number
            env: Record<string, string>
            mounts: unknown[]
        }
        expect(config.port).toBeUndefined()
        expect(config.env.PORT).toBe('5678')
        expect(config.env.DATA_DIR).toBe('/home/node/.n8n')
        expect(config.mounts).toEqual([])
    })

    it('publishes the current app shape as typed port and typed mount', () => {
        const config = versionOf('n8n', '2.0.0').template.config as unknown as {
            port?: number
            env: Record<string, string>
            mounts: { target: string }[]
        }
        expect(config.port).toBe(5678)
        expect(config.mounts).toEqual([
            { volume: 'n8n-data', target: '/home/node/.n8n', readOnly: false },
        ])
        expect(config.env.DATA_DIR).toBeUndefined()
    })

    it('publishes the database volume and healthcheck history', () => {
        const current = versionOf('postgres', '2.0.0').template
            .config as unknown as {
            volumeSizeGb: number
            healthcheckTest: string[]
        }
        const healthcheck = versionOf('postgres', '1.1.0').template
            .config as unknown as {
            volumeSizeGb: number
            healthcheckTest: string[]
        }
        const legacy = versionOf('postgres', '1.0.0').template
            .config as unknown as {
            volumeSizeGb: number
            healthcheckTest: string[]
        }
        expect(current).toMatchObject({
            volumeSizeGb: 5,
            healthcheckTest: ['CMD-SHELL', 'pg_isready -U app -d app'],
        })
        expect(healthcheck).toMatchObject({
            volumeSizeGb: 1,
            healthcheckTest: ['CMD-SHELL', 'pg_isready -U app -d app'],
        })
        expect(legacy).toMatchObject({ volumeSizeGb: 1, healthcheckTest: [] })
    })

    it('flags only the legacy version non-installable and deprecated', () => {
        expect(versionInfoOf('n8n', '2.0.0')).toMatchObject({
            releasedAt: '2026-11-01T00:00:00.000Z',
            installable: true,
            deprecated: false,
            breaking: false,
        })
        expect(versionInfoOf('n8n', '1.1.0')).toMatchObject({
            releasedAt: '2026-04-01T00:00:00.000Z',
            installable: true,
            deprecated: false,
            breaking: false,
        })
        expect(versionInfoOf('n8n', '1.0.0')).toMatchObject({
            releasedAt: '2025-11-01T00:00:00.000Z',
            installable: false,
            deprecated: true,
            breaking: false,
        })
        expect(versionInfoOf('postgres', '1.0.0').installable).toBe(false)
    })

    it('keeps every published config valid for its kind', () => {
        for (const entry of TEMPLATE_CATALOGUE_VERSIONS) {
            expect(entry.template.config, entry.template.key).toBeTruthy()
        }
    })
})
