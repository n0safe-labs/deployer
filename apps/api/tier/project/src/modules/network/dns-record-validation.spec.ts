import { describe, expect, it } from 'vitest'

import { checkProvisionedRecord } from './dns-record-validation'

describe('checkProvisionedRecord', () => {
    it.each(['A', 'AAAA', 'CNAME', 'TXT'])('allows %s', (type) => {
        const result = checkProvisionedRecord({
            type,
            name: 'app',
            zoneName: 'example.com',
        })
        expect(result).toEqual({ ok: true, name: 'app.example.com' })
    })

    it('rejects a type outside the provisionable allowlist', () => {
        const result = checkProvisionedRecord({
            type: 'MX',
            name: 'app',
            zoneName: 'example.com',
        })
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.reason).toMatch(/not allowed/)
    })

    it('keeps a fully-qualified name inside the project zone', () => {
        // `evil.com` is treated as a label under the zone and sent fully-qualified,
        // so the write still lands inside it — never at `evil.com`.
        const result = checkProvisionedRecord({
            type: 'A',
            name: 'evil.com',
            zoneName: 'example.com',
        })
        expect(result).toEqual({ ok: true, name: 'evil.com.example.com' })
    })

    it('rejects the zone apex', () => {
        const apex = checkProvisionedRecord({
            type: 'A',
            name: 'example.com',
            zoneName: 'example.com',
        })
        expect(apex.ok).toBe(false)
        if (!apex.ok) expect(apex.reason).toMatch(/apex/)

        const at = checkProvisionedRecord({
            type: 'A',
            name: '@',
            zoneName: 'example.com',
        })
        expect(at.ok).toBe(false)
    })

    it.each(['api', 'web', 'setup', 'console'])(
        'rejects the reserved platform label %s',
        (label) => {
            const result = checkProvisionedRecord({
                type: 'A',
                name: label,
                zoneName: 'example.com',
            })
            expect(result.ok).toBe(false)
            if (!result.ok) expect(result.reason).toMatch(/reserved/)
        }
    )

    it('rejects a wildcard', () => {
        const result = checkProvisionedRecord({
            type: 'A',
            name: '*.example.com',
            zoneName: 'example.com',
        })
        expect(result.ok).toBe(false)
    })

    it('rejects provisioning when no zone is configured', () => {
        const result = checkProvisionedRecord({
            type: 'A',
            name: 'app',
            zoneName: null,
        })
        expect(result.ok).toBe(false)
    })
})
