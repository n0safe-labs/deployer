import { describe, expect, it, vi } from 'vitest'

import type { ProjectTransferReport } from '@deployer/bff-contracts'

import {
    defaultCloneName,
    downloadTransferBundle,
    parseServiceNames,
    transferStatusLabel,
    transferStatusTone,
    transferSummary,
    visibleTransferRows,
} from './model'

const report = (
    overrides: Partial<ProjectTransferReport> = {}
): ProjectTransferReport => ({
    status: 'success',
    dryRun: false,
    projectId: 'p1',
    projectName: 'Shop',
    projectCreated: true,
    summary: {
        created: 2,
        reused: 1,
        skipped: 1,
        renamed: 1,
        failed: 0,
        requiredSecrets: 2,
    },
    resources: [],
    requiredSecrets: [],
    errors: [],
    ...overrides,
})

describe('clone and import form model', () => {
    it('derives a clone name and parses a comma/newline service subset', () => {
        expect(defaultCloneName('Shop')).toBe('Shop copy')
        expect(defaultCloneName('  ')).toBe('Project copy')
        expect(parseServiceNames('api, web\napi')).toEqual(['api', 'web'])
        expect(parseServiceNames(' , ')).toBeUndefined()
    })

    it('summarises every non-zero action and the required secrets', () => {
        expect(transferSummary(report())).toBe(
            '2 created · 1 renamed · 1 reused · 1 skipped · 2 secrets to supply'
        )
        expect(transferSummary(report({ dryRun: true }))).toContain('created')
    })

    it('uses a distinct tone and title for preview, partial and rolled back', () => {
        expect(transferStatusTone(report())).toBe('success')
        expect(transferStatusTone(report({ status: 'partial' }))).toBe('warn')
        expect(transferStatusTone(report({ status: 'failed' }))).toBe('danger')
        expect(transferStatusLabel(report({ dryRun: true }))).toBe(
            'Preview ready'
        )
        expect(transferStatusLabel(report({ status: 'failed' }))).toBe(
            'Import rolled back'
        )
    })

    it('caps the rendered rows and reports how many were hidden', () => {
        const resources = Array.from({ length: 45 }, (_, index) => ({
            kind: 'service' as const,
            sourceKey: `s${String(index)}`,
            sourceName: `service-${String(index)}`,
            targetId: null,
            targetName: `service-${String(index)}`,
            action: 'created' as const,
            reason: null,
        }))
        const visible = visibleTransferRows(report({ resources }))
        expect(visible.rows).toHaveLength(40)
        expect(visible.hidden).toBe(5)
    })
})

describe('downloadTransferBundle', () => {
    it('saves the server content under its filename with the declared type', () => {
        const click = vi.fn()
        const link = { href: '', download: '', click }
        const createElement = vi.fn(() => link)
        const createObjectURL = vi
            .spyOn(URL, 'createObjectURL')
            .mockReturnValue('blob:test')
        const revokeObjectURL = vi
            .spyOn(URL, 'revokeObjectURL')
            .mockImplementation(() => undefined)

        downloadTransferBundle(
            {
                format: 'json',
                contentType: 'application/json',
                filename: 'shop.project.json',
                schemaVersion: 'deployer.project-export/v1',
                checksum: `sha256:${'a'.repeat(64)}`,
                exportedAt: '2026-01-01T00:00:00.000Z',
                content: '{"project":{"name":"Shop"}}',
            },
            { createElement } as unknown as Pick<Document, 'createElement'>
        )

        expect(createElement).toHaveBeenCalledWith('a')
        expect(link.download).toBe('shop.project.json')
        expect(link.href).toBe('blob:test')
        expect(click).toHaveBeenCalled()
        expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:test')

        createObjectURL.mockRestore()
        revokeObjectURL.mockRestore()
    })
})
