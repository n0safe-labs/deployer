import { describe, expect, it } from 'vitest'

import {
    domainCertificateRowSchema,
    projectDomainCertificatesByDomainIdInputSchema,
    projectDomainCertificatesByDomainIdOutputSchema,
    projectFindDomainCertificateInputSchema,
    projectFindDomainCertificateOutputSchema,
    projectInternalContract,
    projectListDomainCertificatesOutputSchema,
    projectPlatformInventoryCountsOutputSchema,
    projectPromotePreviewMappingInputSchema,
    projectPromotePreviewMappingOutputSchema,
    projectServiceLabelsInputSchema,
    projectServiceLabelsOutputSchema,
    projectServiceMetadataMergeInputSchema,
    projectServiceMetadataMergeOutputSchema,
    projectStatusPageResolveOutputSchema,
    projectStatusPageSlugTakenInputSchema,
    projectStatusPageSlugTakenOutputSchema,
    projectUpsertDomainCertificateInputSchema,
    projectUpsertDomainCertificateOutputSchema,
    serviceContract,
} from './index'

const SERVICE_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

describe('project internal contract', () => {
    it('parses a service metadata merge input', () => {
        const parsed = projectServiceMetadataMergeInputSchema.parse({
            serviceId: SERVICE_ID,
            patch: { imageTag: 'latest' },
        })

        expect(parsed.patch).toEqual({ imageTag: 'latest' })
    })

    it('parses the merge output', () => {
        expect(projectServiceMetadataMergeOutputSchema.parse({ updated: true })).toEqual(
            { updated: true }
        )
    })

    it('rejects a non-uuid service id', () => {
        expect(() =>
            projectServiceMetadataMergeInputSchema.parse({
                serviceId: 'svc-1',
                patch: {},
            })
        ).toThrow()
    })

    it('parses platform inventory counts', () => {
        expect(
            projectPlatformInventoryCountsOutputSchema.parse({
                services: 2,
                projects: 1,
                groups: 3,
            })
        ).toEqual({ services: 2, projects: 1, groups: 3 })
        expect(() =>
            projectPlatformInventoryCountsOutputSchema.parse({
                services: -1,
                projects: 0,
                groups: 0,
            })
        ).toThrow()
    })

    it('parses service label inputs and outputs', () => {
        const input = projectServiceLabelsInputSchema.parse({
            ids: [SERVICE_ID],
            limit: 10,
        })
        expect(input.ids).toEqual([SERVICE_ID])
        expect(
            projectServiceLabelsOutputSchema.parse({
                services: [{ id: SERVICE_ID, name: 'api' }],
            })
        ).toEqual({ services: [{ id: SERVICE_ID, name: 'api' }] })
        expect(() =>
            projectServiceLabelsInputSchema.parse({ limit: 501 })
        ).toThrow()
    })

    it('parses a resolved status page with a nullable page', () => {
        const view = {
            rootGroupId: 'group-1',
            settings: { slug: 'status', title: 'Status', message: 'ok' },
            settingsUpdatedAt: new Date('2026-12-16T10:00:00.000Z'),
            services: [{ id: SERVICE_ID, name: 'api', active: true }],
        }
        expect(
            projectStatusPageResolveOutputSchema.parse({ page: view }).page
                ?.settings.slug
        ).toBe('status')
        expect(
            projectStatusPageResolveOutputSchema.parse({ page: null })
        ).toEqual({ page: null })
    })

    it('parses slug-taken input and output', () => {
        expect(
            projectStatusPageSlugTakenInputSchema.parse({
                slug: 'status',
                excludeRootId: null,
            })
        ).toEqual({ slug: 'status', excludeRootId: null })
        expect(
            projectStatusPageSlugTakenOutputSchema.parse({ taken: true })
        ).toEqual({ taken: true })
    })

    it('parses domain certificate row shapes', () => {
        const domainId = '11111111-1111-4111-8111-111111111111'
        const row = {
            id: '22222222-2222-4222-8222-222222222222',
            projectDomainId: domainId,
            host: 'www.example.com',
            status: 'valid',
            issuer: 'ca',
            subject: null,
            notBefore: new Date('2026-12-01T00:00:00.000Z'),
            notAfter: null,
            lastError: null,
            lastCheckedAt: new Date('2026-12-21T00:00:00.000Z'),
            createdAt: new Date('2026-12-21T00:00:00.000Z'),
            updatedAt: new Date('2026-12-21T00:00:00.000Z'),
        }
        expect(domainCertificateRowSchema.parse(row).host).toBe(row.host)
        expect(
            projectListDomainCertificatesOutputSchema.parse({
                certificates: [row],
            }).certificates
        ).toHaveLength(1)
        expect(
            projectFindDomainCertificateInputSchema.parse({
                projectDomainId: domainId,
                host: row.host,
            }).host
        ).toBe(row.host)
        expect(
            projectFindDomainCertificateOutputSchema.parse({
                certificate: null,
            })
        ).toEqual({ certificate: null })
        expect(
            projectDomainCertificatesByDomainIdInputSchema.parse({
                projectDomainId: domainId,
            }).projectDomainId
        ).toBe(domainId)
        expect(
            projectDomainCertificatesByDomainIdOutputSchema.parse({
                certificates: [],
            })
        ).toEqual({ certificates: [] })
        expect(() =>
            projectFindDomainCertificateInputSchema.parse({
                projectDomainId: 'domain-1',
                host: row.host,
            })
        ).toThrow()
    })

    it('parses domain certificate upsert inputs', () => {
        const input = projectUpsertDomainCertificateInputSchema.parse({
            projectDomainId: '11111111-1111-4111-8111-111111111111',
            host: 'www.example.com',
            status: 'missing',
            issuer: null,
            subject: null,
            notBefore: null,
            notAfter: null,
            lastError: 'no certificate presented',
            lastCheckedAt: new Date('2026-12-21T00:00:00.000Z'),
        })
        expect(input.status).toBe('missing')
        expect(() =>
            projectUpsertDomainCertificateInputSchema.parse({
                ...input,
                status: 'unknown',
            })
        ).toThrow()
        expect(
            projectUpsertDomainCertificateOutputSchema.parse({
                certificate: {
                    id: '22222222-2222-4222-8222-222222222222',
                    projectDomainId: input.projectDomainId,
                    host: input.host,
                    status: input.status,
                    issuer: input.issuer,
                    subject: input.subject,
                    notBefore: input.notBefore,
                    notAfter: input.notAfter,
                    lastError: input.lastError,
                    lastCheckedAt: input.lastCheckedAt,
                    createdAt: input.lastCheckedAt,
                    updatedAt: input.lastCheckedAt,
                },
            }).certificate.status
        ).toBe('missing')
    })

    it('parses preview mapping promotion input and output', () => {
        const input = projectPromotePreviewMappingInputSchema.parse({
            serviceId: SERVICE_ID,
            previewName: 'pr-123',
        })
        expect(input.previewName).toBe('pr-123')
        expect(
            projectPromotePreviewMappingOutputSchema.parse({
                promoted: false,
                host: null,
                reason: 'no_domain_mapping',
            })
        ).toEqual({
            promoted: false,
            host: null,
            reason: 'no_domain_mapping',
        })
        expect(
            projectPromotePreviewMappingOutputSchema.parse({
                promoted: true,
                host: 'pr-123.example.com',
                mappingId: '22222222-2222-4222-8222-222222222222',
            }).promoted
        ).toBe(true)
    })

    it('exposes exactly the internal project operations', () => {
        expect(Object.keys(projectInternalContract)).toEqual([
            'mergeServiceMetadata',
            'platformInventoryCounts',
            'serviceLabels',
            'statusPageResolve',
            'statusPageSlugTaken',
            'listDomainCertificates',
            'findDomainCertificate',
            'upsertDomainCertificate',
            'domainCertificatesByDomainId',
            'promotePreviewMapping',
        ])
    })

    it('keeps the peer merge off the public service router', () => {
        expect(serviceContract).not.toHaveProperty('mergeServiceMetadata')
    })
})
