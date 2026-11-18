import { describe, expect, it } from 'vitest'

import { isLikelySecretKey } from '@/app/dashboard/projects/_utils/env-file'

import { exportEnvRows } from './env'

const generated = new Date('2026-11-18T14:02:00.000Z')
const options = {
    isSecret: isLikelySecretKey,
    route: 'projects/p1/services/s1/configuration/environment',
    filename: 'service-env-p1-prod',
    generated,
}

describe('exportEnvRows', () => {
    it('writes only the rows it is given, never the full list', () => {
        const visible = [
            { key: 'DATABASE_URL', value: 'postgres://db' },
            { key: 'LOG_LEVEL', value: 'debug' },
        ]
        const result = exportEnvRows(visible, options)
        expect(result.rows).toBe(2)
        expect(result.text).toContain('DATABASE_URL=postgres://db')
        expect(result.text).toContain('LOG_LEVEL=debug')
        // A key the search hid is not in the file even if the page still holds it.
        expect(result.text).not.toContain('CACHE_URL')
    })

    it('writes secret keys with an empty value and a comment, never plaintext', () => {
        const result = exportEnvRows(
            [
                { key: 'DATABASE_URL', value: 'postgres://db' },
                { key: 'API_TOKEN', value: 'super-secret-value' },
            ],
            options
        )
        expect(result.text).not.toContain('super-secret-value')
        expect(result.text).not.toContain('••')
        expect(result.text).toContain(
            '# API_TOKEN is secret; its value is omitted from this export\nAPI_TOKEN='
        )
        expect(result.text).toContain('# 1 secret value(s) omitted: API_TOKEN')
        expect(result.secrets).toBe(1)
        expect(result.rows).toBe(2)
    })

    it('names the search filter in the header and the filename', () => {
        const result = exportEnvRows([{ key: 'DB_HOST', value: 'db' }], {
            ...options,
            filters: { search: 'DB' },
        })
        expect(result.text).toContain('# filters: search=DB')
        expect(result.filename).toBe(
            'service-env-p1-prod-2026-11-18-search=db.env'
        )
    })

    it('uses the scoped filename and no filter slug when the search is empty', () => {
        const result = exportEnvRows([], options)
        expect(result.filename).toBe('service-env-p1-prod-2026-11-18.env')
        expect(result.text).toContain('# filters: none')
    })

    it('skips keys that are not writable in a .env file', () => {
        const result = exportEnvRows(
            [{ key: 'not a key', value: 'x' }],
            options
        )
        expect(result.rows).toBe(0)
        expect(result.text).not.toContain('not a key')
    })
})
