import { describe, expect, it } from 'vitest'

import {
    SERVICE_PATCH_MAX_BYTES,
    SERVICE_PATCH_MAX_COUNT,
    SERVICE_PATCH_TOTAL_MAX_BYTES,
    servicePatchPathIssue,
    servicePatchSchema,
    servicePatchesInputSchema,
    servicePatchesSchema,
} from '../index'

const patch = (path: string, content = 'x') => ({ path, content })

describe('service patch contract (FEAT-046)', () => {
    it('accepts relative file paths with "." segments', () => {
        expect(
            servicePatchesSchema.safeParse([
                patch('Dockerfile', 'FROM alpine'),
                patch('./deploy/nginx.conf', 'server {}'),
            ]).success
        ).toBe(true)
    })

    it.each([
        ['/etc/passwd', 'relative'],
        ['../escape', '".."'],
        ['a/../../escape', '".."'],
        ['C:/Windows', 'drive letter'],
        ['C:file', 'drive letter'],
        ['file\0', 'NUL'],
        ['file\nname', 'line break'],
        ['dir\\file', '"/" separators'],
        ['a//b', 'empty segment'],
        ['dir/', 'empty segment'],
        ['', 'must not be empty'],
    ])('rejects %s', (candidate, reason) => {
        const issue = servicePatchPathIssue(candidate)
        expect(issue).toContain(reason)
        expect(servicePatchSchema.safeParse(patch(candidate)).success).toBe(
            false
        )
    })

    it('enforces the per-file, count and total bounds', () => {
        expect(
            servicePatchSchema.safeParse(
                patch('big.txt', 'x'.repeat(SERVICE_PATCH_MAX_BYTES + 1))
            ).success
        ).toBe(false)

        expect(
            servicePatchesInputSchema.safeParse(
                Array.from(
                    { length: SERVICE_PATCH_MAX_COUNT + 1 },
                    (_, index) => patch(`file-${String(index)}.txt`)
                )
            ).success
        ).toBe(false)

        const total = servicePatchesInputSchema.safeParse(
            Array.from({ length: 5 }, (_, index) =>
                patch(
                    `big-${String(index)}.txt`,
                    'x'.repeat(SERVICE_PATCH_MAX_BYTES)
                )
            )
        )
        expect(total.success).toBe(false)
        expect(
            total.error?.issues.some((issue) =>
                issue.message.includes(String(SERVICE_PATCH_TOTAL_MAX_BYTES))
            )
        ).toBe(true)
    })

    it('rejects the same normalized path twice', () => {
        const parsed = servicePatchesInputSchema.safeParse([
            patch('a/b.txt'),
            patch('./a/b.txt'),
        ])

        expect(parsed.success).toBe(false)
        expect(
            parsed.error?.issues.some((issue) =>
                issue.message.includes('applied twice')
            )
        ).toBe(true)
    })

    it('never puts content into a validation message', () => {
        const content = 'top-secret-value'
        const parsed = servicePatchesInputSchema.safeParse([
            patch('Dockerfile', content),
            patch('./Dockerfile', content),
        ])

        expect(parsed.success).toBe(false)
        expect(JSON.stringify(parsed.error?.issues)).not.toContain(content)
    })
})
