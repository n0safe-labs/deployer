import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
    serviceCreateInputSchema,
    serviceDraftListQuerySchema,
    serviceDraftPublishBodySchema,
    serviceDraftUpdateInputSchema,
    serviceDraftUpdateContract,
    serviceDraftPublishContract,
    serviceDraftDiscardContract,
    serviceDraftAdoptLegacyBodySchema,
    draftDomainErrorContracts,
} from '@deployer/project-contracts'
import { ErrorDefinitionBuilder } from '@deployer/orpc-utils/builder/core/error-builder'

function descriptor(contract: unknown) {
    return (
        contract as {
            '~orpc': {
                meta: { '~openapi': { method: string; path: string } }
                errorMap: Record<string, unknown>
                inputSchemas: readonly {
                    '~standard': { validate: (input: unknown) => unknown }
                }[]
            }
        }
    )['~orpc']
}

describe('H07 draft contracts', () => {
    it('accepts draft on create and strips server-managed fields', () => {
        const parsed = serviceCreateInputSchema.parse({
            projectId: '11111111-1111-4111-8111-111111111111',
            name: 'web',
            type: 'application',
            providerId: 'container-registry',
            builderId: 'manual',
            draft: {
                unmet: ['group.backed'],
                intent: { kind: 'any-service' },
            },
            state: 'active',
            revision: 9,
            setup: { unmet: [] },
            createdBy: 'attacker',
        })
        expect(parsed.draft).toEqual({
            unmet: ['group.backed'],
            intent: { kind: 'any-service' },
        })
        expect(parsed).not.toHaveProperty('state')
        expect(parsed).not.toHaveProperty('revision')
        expect(parsed).not.toHaveProperty('setup')
        expect(parsed).not.toHaveProperty('createdBy')
    })

    it('validates draft intent shape and rejects invalid intent variants', () => {
        const base = {
            projectId: '11111111-1111-4111-8111-111111111111',
            name: 'web',
            type: 'application',
            providerId: 'container-registry',
            builderId: 'manual',
        }
        expect(
            serviceCreateInputSchema.safeParse({
                ...base,
                draft: {
                    unmet: [],
                    intent: {
                        kind: 'service',
                        primitive: 'container',
                        source: 'git',
                        publicPorts: true,
                    },
                },
            }).success
        ).toBe(true)
        expect(
            serviceCreateInputSchema.safeParse({
                ...base,
                draft: {
                    unmet: [],
                    intent: { kind: 'service', source: 'ftp' },
                },
            }).success
        ).toBe(false)
    })

    it('draft update strips lifecycle fields and requires expectedRevision', () => {
        expect(
            serviceDraftUpdateInputSchema.safeParse({ name: 'web' }).success
        ).toBe(false)
        const parsed = serviceDraftUpdateInputSchema.parse({
            name: 'web2',
            expectedRevision: 3,
            state: 'active',
            revision: 99,
            setup: null,
            createdBy: 'other',
        })
        expect(parsed).toMatchObject({
            name: 'web2',
            expectedRevision: 3,
            setup: null,
            depth: 0,
        })
        expect(parsed).not.toHaveProperty('state')
        expect(parsed).not.toHaveProperty('revision')
        expect(parsed).not.toHaveProperty('createdBy')
    })

    it('publish body and discard query require a positive revision', () => {
        expect(
            serviceDraftPublishBodySchema.safeParse({ expectedRevision: 0 })
                .success
        ).toBe(false)
        expect(
            serviceDraftPublishBodySchema.parse({ expectedRevision: 2 })
        ).toEqual({ expectedRevision: 2 })
        const discardDescriptor = descriptor(serviceDraftDiscardContract)
        const discardSchema = discardDescriptor.inputSchemas[0]
        if (discardSchema === undefined) {
            throw new Error('the contract declares no input schema')
        }
        expect(
            discardSchema['~standard'].validate({
                params: { draftId: '11111111-1111-4111-8111-111111111111' },
                query: { expectedRevision: '4' },
            })
        ).toBeTruthy()
        expect(serviceDraftListQuerySchema.parse({})).toMatchObject({
            limit: 20,
            offset: 0,
        })
        expect(
            serviceDraftListQuerySchema.safeParse({ limit: 1000 }).success
        ).toBe(false)
    })

    it('declares the stable DRAFT_CONFLICT and DRAFT_NOT_READY 409 errors', () => {
        const definitions = draftDomainErrorContracts(
            (code) => new ErrorDefinitionBuilder(code)
        )
        const codes = definitions.map((definition) =>
            (
                definition as unknown as {
                    _getDefinition(): { code: string; status?: number }
                }
            )._getDefinition()
        )
        expect(codes).toContainEqual(
            expect.objectContaining({ code: 'DRAFT_CONFLICT', status: 409 })
        )
        expect(codes).toContainEqual(
            expect.objectContaining({ code: 'DRAFT_NOT_READY', status: 409 })
        )
        expect(
            descriptor(serviceDraftUpdateContract).meta['~openapi'].method
        ).toBe('PATCH')
        expect(
            descriptor(serviceDraftPublishContract).meta['~openapi'].path
        ).toContain('publish')
        expect(
            serviceDraftAdoptLegacyBodySchema.safeParse({
                serviceId: '11111111-1111-4111-8111-111111111111',
                expectedRevision: 1,
                setup: { unmet: [], intent: { kind: 'any-service' } },
            }).success
        ).toBe(true)
    })
})

describe('H07 migration SQL content smoke', () => {
    it('migration file is shipped under global migrations', () => {
        expect(
            readFileSync(
                new URL(
                    '../../../../../schema/migrations/global/20261216015200_0351_service_drafts/migration.sql',
                    import.meta.url
                ),
                'utf8'
            )
        ).toContain('0351_service_drafts')
    })
})
