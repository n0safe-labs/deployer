import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { EnvironmentVariableEntry } from '@deployer/project-contracts/modules/project/environment-variables/shared'


import { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { ProjectsReadService } from './projects-read.service'

const PLAINTEXT = 'bound-plaintext-must-never-leak'

const binding = {
    id: 'binding-1',
    name: 'db-pass',
    ref: 'secret://db-pass',
    environmentId: 'env-9',
    environmentName: 'production',
    variableId: 'variable-9',
    key: 'DATABASE_PASSWORD',
    description: null,
    createdAt: '2026-01-01T00:00:00.000Z',
}

/** One stored row; a test overrides only the field it is about. */
function stored(
    overrides: Partial<EnvironmentVariableEntry> = {}
): EnvironmentVariableEntry {
    return {
        id: 'v1',
        serviceId: null,
        key: 'DB_PASSWORD',
        isSecret: false,
        value: '${{secrets.db-pass}}',
        ref: 'env:v1',
        masked: '${{secrets.db-pass}}',
        hasValue: true,
        description: null,
        previewValue: null,
        hasPreviewValue: false,
        isPreview: false,
        isDynamic: false,
        template: null,
        resolutionStatus: 'resolved',
        resolutionError: null,
        lastResolved: null,
        references: [],
        maskedResolved: null,
        hasResolvedValue: false,
        secretVersion: 1,
        previousVersion: null,
        hasPreviousValue: false,
        rotationPending: false,
        rotatedAt: null,
        scanFindings: [],
        valueRedacted: false,
        ...overrides,
    }
}

function makeService(options: {
    variables: EnvironmentVariableEntry[]
    bindings?: { items: (typeof binding)[] } | Error
}) {
    const findById = vi.fn(() =>
        Effect.succeed({
            id: 'project-1',
            name: 'Payments',
            ownerId: 'user-1',
        })
    )
    const getEnvironment = vi.fn(() =>
        Effect.succeed({
            id: 'env-1',
            name: 'production',
            slug: 'production',
            kind: 'stable',
            description: null,
            isActive: true,
            requireApproval: false,
            status: 'active',
        })
    )
    const listEnvironmentVariables = vi.fn(() =>
        Effect.succeed({
            environmentId: 'env-1',
            variables: options.variables,
        })
    )
    const listSecrets = vi.fn(() =>
        options.bindings instanceof Error
            ? Effect.fail(options.bindings)
            : Effect.succeed(options.bindings ?? { items: [binding] })
    )
    const effect = {
        project: { findById, getEnvironment, listEnvironmentVariables },
        declarative: { secrets: { list: listSecrets } },
    }
    const port = { effect } as unknown as ProjectReadsPort['Service']
    const reads = provideTo(
        new ProjectsReadService.live(),
        (program) =>
            program.pipe(
                Effect.provideService(ProjectReadsPort, port),
                Effect.provideService(
                    ScreenReadService,
                    new ScreenReadService.live()
                )
            ) as Effect.Effect<unknown, unknown>
    )
    return { reads, listSecrets }
}

// The BFF contracts package resolves types from its built declarations,
// which predate the additive `secretReference` field (root `build:types` is
// the primary's gate), so the spec reads the field through this local shape.
type SecretReferenceShape = {
    name: string
    resolvesTo: {
        environmentId: string
        environmentName: string | null
        variableKey: string
    } | null
    readRule: 'project-read'
}

const secretReferenceOf = (
    variable: unknown
): SecretReferenceShape | undefined =>
    (variable as { secretReference?: SecretReferenceShape }).secretReference

describe('ProjectsReadService.variables — secret references (E07)', () => {
    it('PROOF: a read returns the reference and never the bound plaintext', async () => {
        // The upstream entry also carries a resolved plaintext surface
        // (`maskedResolved` populated, `hasResolvedValue: true`) — the exact
        // shape a leak would travel through. The serialised BFF output must
        // contain the reference text and must not contain the plaintext
        // anywhere.
        const { reads } = makeService({
            variables: [
                stored({
                    maskedResolved: PLAINTEXT,
                    hasResolvedValue: true,
                }),
            ],
        })

        const view = await Effect.runPromise(
            reads.variables('project-1', 'env-1')
        )
        const serialised = JSON.stringify(view)

        expect(serialised).toContain('${{secrets.db-pass}}')
        expect(serialised).not.toContain(PLAINTEXT)
        expect(view.variables).toHaveLength(1)
        const variable = view.variables[0]
        expect(variable?.value).toBe('${{secrets.db-pass}}')
        expect(variable?.maskedResolved).toBeNull()
        expect(secretReferenceOf(variable)).toEqual({
            name: 'db-pass',
            resolvesTo: {
                environmentId: 'env-9',
                environmentName: 'production',
                variableKey: 'DATABASE_PASSWORD',
            },
            readRule: 'project-read',
        })
    })

    it('marks an unbound reference with resolvesTo null', async () => {
        const { reads } = makeService({
            variables: [stored()],
            bindings: { items: [] },
        })

        const view = await Effect.runPromise(
            reads.variables('project-1', 'env-1')
        )
        expect(secretReferenceOf(view.variables[0])).toEqual({
            name: 'db-pass',
            resolvesTo: null,
            readRule: 'project-read',
        })
        expect(JSON.stringify(view)).not.toContain(PLAINTEXT)
    })

    it('degrades to resolvesTo null when the registry leg cannot be read', async () => {
        const { reads } = makeService({
            variables: [stored()],
            bindings: new Error('project service unavailable'),
        })

        const view = await Effect.runPromise(
            reads.variables('project-1', 'env-1')
        )
        expect(secretReferenceOf(view.variables[0])?.resolvesTo).toBeNull()
        expect(view.variables[0]?.value).toBe('${{secrets.db-pass}}')
    })

    it('leaves a dynamic row alone: its ${{secrets.KEY}} template token is a same-scope lookup, not a registry reference', async () => {
        const { reads, listSecrets } = makeService({
            variables: [
                stored({
                    key: 'TOKEN',
                    value: null,
                    masked: '••••••',
                    isDynamic: true,
                    template: '${{secrets.db-pass}}',
                }),
            ],
        })

        const view = await Effect.runPromise(
            reads.variables('project-1', 'env-1')
        )
        expect(secretReferenceOf(view.variables[0])).toBeUndefined()
        expect(view.variables[0]?.template).toBe('${{secrets.db-pass}}')
        expect(listSecrets).not.toHaveBeenCalled()
    })

    it('attaches nothing to an ordinary fixed row', async () => {
        const { reads, listSecrets } = makeService({
            variables: [
                stored({
                    key: 'PORT',
                    value: '8080',
                    masked: '8080',
                }),
            ],
        })

        const view = await Effect.runPromise(
            reads.variables('project-1', 'env-1')
        )
        expect(secretReferenceOf(view.variables[0])).toBeUndefined()
        expect(view.variables[0]?.value).toBe('8080')
        expect(listSecrets).not.toHaveBeenCalled()
    })
})
