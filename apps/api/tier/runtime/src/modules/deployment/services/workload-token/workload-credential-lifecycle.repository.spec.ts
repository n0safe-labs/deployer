import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RuntimeCapabilityPolicyRow } from '@deployer/schema/global/runtime/capability-policy'
import type { WorkloadCredentialLifecycleRow } from '@deployer/schema/global/runtime/workload-credential-lifecycle'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import { WorkloadCredentialLifecycleConflictError } from './workload-credential-lifecycle.errors'
import {
    resolveWorkloadCredentialScopes,
    WorkloadCredentialLifecycleRepository,
} from './workload-credential-lifecycle.repository'
import { DEFAULT_WORKLOAD_TOKEN_SCOPES } from './workload-token'

const ORG = 'org-1'
const PROJECT = 'project-1'
const DEPLOYMENT = 'deployment-1'

function policyRow(
    overrides: Partial<RuntimeCapabilityPolicyRow> = {}
): RuntimeCapabilityPolicyRow {
    return {
        id: 'policy-1',
        organizationId: ORG,
        scopeKind: 'organization',
        scopeRef: ORG,
        projectId: null,
        deploymentId: null,
        allowedFeatures: ['identity', 'logs'],
        deniedProcedures: [],
        allowedScopes: ['identity', 'logs.read'],
        revision: 1,
        updatedBy: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        ...overrides,
    }
}

function resolve(rows: readonly RuntimeCapabilityPolicyRow[]) {
    return resolveWorkloadCredentialScopes({
        organizationId: ORG,
        projectId: PROJECT,
        deploymentId: DEPLOYMENT,
        serviceId: 'service-1',
        environment: 'production',
        environmentId: '00000000-0000-4000-8000-000000000003',
        policyRows: rows,
    })
}

describe('resolveWorkloadCredentialScopes', () => {
    it('returns shipped default scopes when no policy row exists', () => {
        expect(resolve([])).toEqual([...DEFAULT_WORKLOAD_TOKEN_SCOPES])
        expect(resolve([])).not.toContain('secrets.write')
    })

    it('intersects allowed scopes with allowed features and ignores unknown values', () => {
        const row = policyRow({
            allowedFeatures: ['identity', 'logs', 'unknown-feature'],
            allowedScopes: ['identity', 'logs.write', 'unknown.scope'],
        })
        expect(resolve([row])).toEqual(['identity', 'logs.write'])
    })

    it('prefers deployment over project over organization policies', () => {
        const organization = policyRow({
            id: 'org-policy',
            allowedFeatures: ['identity'],
            allowedScopes: ['identity'],
        })
        const project = policyRow({
            id: 'project-policy',
            scopeKind: 'project',
            scopeRef: PROJECT,
            projectId: PROJECT,
            allowedFeatures: ['identity', 'config'],
            allowedScopes: ['identity', 'config.read'],
            revision: 2,
        })
        const deployment = policyRow({
            id: 'deployment-policy',
            scopeKind: 'deployment',
            scopeRef: DEPLOYMENT,
            deploymentId: DEPLOYMENT,
            allowedFeatures: ['logs'],
            allowedScopes: ['logs.read', 'identity'],
            revision: 3,
        })

        expect(resolve([organization])).toEqual(['identity'])
        expect(resolve([organization, project])).toEqual([
            'identity',
            'config.read',
        ])
        expect(resolve([organization, project, deployment])).toEqual([
            'logs.read',
        ])
    })

    it('fails closed on empty allowed scopes or excluded features', () => {
        expect(
            resolve([
                policyRow({
                    allowedFeatures: ['identity', 'logs'],
                    allowedScopes: [],
                }),
            ])
        ).toEqual([])
        expect(
            resolve([
                policyRow({
                    allowedFeatures: [],
                    allowedScopes: ['identity', 'logs.read'],
                }),
            ])
        ).toEqual([])
        expect(
            resolve([
                policyRow({
                    allowedFeatures: ['logs'],
                    allowedScopes: ['identity', 'logs.read'],
                }),
            ])
        ).toEqual(['logs.read'])
    })

    it('ignores policies belonging to another organization', () => {
        expect(
            resolve([
                policyRow({
                    organizationId: 'other-org',
                    allowedScopes: [],
                    allowedFeatures: [],
                }),
            ])
        ).toEqual([...DEFAULT_WORKLOAD_TOKEN_SCOPES])
    })
})

describe('WorkloadCredentialLifecycleRepository.rotate status guard', () => {
    it('rejects a revoked source credential inside the transaction without minting', async () => {
        const now = new Date(0)
        const revokedRow: WorkloadCredentialLifecycleRow = {
            credentialId: 'cred-1',
            tokenHash: 'hash',
            organizationId: ORG,
            projectId: PROJECT,
            workloadId: 'workload-1',
            serviceId: 'service-1',
            deploymentId: DEPLOYMENT,
            environment: 'production',
            environmentId: '00000000-0000-4000-8000-000000000003',
            nodeId: 'node-a',
            targetNodeIds: ['node-a'],
            scopes: [...DEFAULT_WORKLOAD_TOKEN_SCOPES],
            status: 'revoked',
            generation: 1,
            issuedAt: now,
            expiresAt: now,
            rotatedFrom: null,
            overlapExpiresAt: null,
            revokedAt: now,
            renewedAt: null,
            rotationReason: null,
            revokedBy: 'user-1',
            revokeReason: 'leaked',
            auditRequestId: null,
            createdBy: null,
            createdAt: now,
            updatedAt: now,
        }
        const tx = {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () => Promise.resolve([revokedRow]),
                    }),
                }),
            }),
        }
        const database = {
            use: (fn: (database: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () => fn(tx),
                    catch: (cause) => cause,
                }),
            transaction: <A, E>(effect: Effect.Effect<A, E>) => effect,
        }
        const mint = vi.fn(() => {
            throw new Error('mint must not run for a revoked credential')
        })
        const repository = new WorkloadCredentialLifecycleRepository()

        await expect(
            Effect.runPromise(
                repository
                    .rotate({
                        sourceCredentialId: 'cred-1',
                        newCredentialId: 'cred-2',
                        nowMs: 1_000,
                        mint,
                    })
                    .pipe(
                        Effect.provideService(RuntimeDb, database as never),
                        Effect.provideService(RuntimeDatabasePort, {} as never)
                    )
            )
        ).rejects.toBeInstanceOf(WorkloadCredentialLifecycleConflictError)
        expect(mint).not.toHaveBeenCalled()
    })
})
