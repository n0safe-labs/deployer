import { stableVolumeName } from '@deployer/contracts-entities'
import { describe, expect, it } from 'vitest'

import { volumesForCreate } from './create-volumes'

import type { PlannedVolume } from '../compose/compose'

const SERVICE = '11111111-2222-3333-4444-555555555555'

function planned(
    volume: Partial<PlannedVolume> & { target: string }
): PlannedVolume {
    return {
        source: '',
        named: false,
        readOnly: false,
        ...volume,
    }
}

describe('volumesForCreate', () => {
    it('keeps a named compose volume by its name', () => {
        expect(
            volumesForCreate(
                [
                    planned({
                        source: 'pgdata',
                        target: '/var/lib/postgresql/data',
                        named: true,
                    }),
                ],
                SERVICE
            )
        ).toEqual([
            {
                kind: 'volume',
                source: 'pgdata',
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ])
    })

    it('carries the read-only flag of a named volume', () => {
        expect(
            volumesForCreate(
                [
                    planned({
                        source: 'assets',
                        target: '/app/assets',
                        named: true,
                        readOnly: true,
                    }),
                ],
                SERVICE
            )[0]?.readOnly
        ).toBe(true)
    })

    it('derives the stable name for an anonymous volume', () => {
        const [row] = volumesForCreate([planned({ target: '/data' })], SERVICE)
        expect(row?.kind).toBe('volume')
        expect(row?.source).toBe(stableVolumeName(SERVICE, '/data'))
        expect(row?.target).toBe('/data')
    })

    it('drops a bind mount: the host path is not carried', () => {
        expect(
            volumesForCreate(
                [
                    planned({ source: './src', target: '/app' }),
                    planned({ source: '/srv/cache', target: '/cache' }),
                ],
                SERVICE
            )
        ).toEqual([])
    })

    it('deduplicates by container path, first managed mount wins', () => {
        const rows = volumesForCreate(
            [
                planned({ source: 'first', target: '/data', named: true }),
                planned({ source: 'second', target: '/data', named: true }),
            ],
            SERVICE
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]?.source).toBe('first')
    })

    it('has no rows when the service declares no volumes', () => {
        expect(volumesForCreate([], SERVICE)).toEqual([])
    })

    it('ignores a target that is not absolute', () => {
        expect(
            volumesForCreate(
                [planned({ source: 'data', target: 'data', named: true })],
                SERVICE
            )
        ).toEqual([])
    })
})
