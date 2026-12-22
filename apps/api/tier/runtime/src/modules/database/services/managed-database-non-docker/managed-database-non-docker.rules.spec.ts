import { describe, expect, it } from 'vitest'

import { ManagedDatabaseRuntimeRefusedError } from './managed-database-non-docker.errors'
import {
    boundKubernetesNamespace,
    boundNomadNamespace,
    buildKubernetesManagedDatabaseManifests,
    buildNomadManagedDatabaseJob,
    canonicalJson,
    hasManagedDatabaseOwnership,
    managedDatabaseOwnershipLabels,
    managedDatabaseRuntimeExternalName,
    managedDatabaseRuntimeRequestHash,
    normalizeRuntimeIdempotencyKey,
    parseKubernetesManagedDatabaseStatus,
    parseNomadManagedDatabaseStatus,
    validateProvider,
    type ManagedDatabaseNonDockerDatabase,
} from './managed-database-non-docker.rules'

const DB_ID = '66666666-6666-4666-8666-666666666666'

const database: ManagedDatabaseNonDockerDatabase = {
    id: DB_ID,
    organizationId: 'org_abc',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: '11111111-1111-4111-8111-111111111111',
    name: 'shop-db',
    engine: 'postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'shop',
    username: 'app',
    password: 'SUPER-SECRET',
    status: 'running',
    volumeName: 'deployer-db-1111111111111111',
    metadata: null,
}

describe('managed database non-Docker rules', () => {
    it('validates provider, idempotency key and deterministic external name', () => {
        expect(validateProvider('kubernetes')).toBe('kubernetes')
        expect(validateProvider('nomad')).toBe('nomad')
        expect(() => validateProvider('docker')).toThrow()
        expect(normalizeRuntimeIdempotencyKey('key-1')).toBe('key-1')
        expect(() => normalizeRuntimeIdempotencyKey(' key-1 ')).toThrow()
        expect(() => normalizeRuntimeIdempotencyKey('bad key')).toThrow()
        expect(managedDatabaseRuntimeExternalName(DB_ID)).toBe(
            'deployer-db-6666666666664666'
        )
        expect(managedDatabaseRuntimeExternalName(DB_ID)).toBe(
            managedDatabaseRuntimeExternalName(DB_ID)
        )
    })

    it('builds deterministic ownership labels and checks ownership strictly', () => {
        const labels = managedDatabaseOwnershipLabels({
            organizationId: database.organizationId,
            projectId: database.projectId,
            serviceId: database.serviceId,
            managedDatabaseId: database.id,
        })
        expect(labels['deployer-managed-by']).toBe('deployer-runtime')
        expect(labels['deployer-managed-database-id']).toBe(DB_ID)
        expect(labels['deployer-organization-id']).toBe('org_abc')
        expect(hasManagedDatabaseOwnership(labels, labels)).toBe(true)
        expect(
            hasManagedDatabaseOwnership(
                { ...labels, 'deployer-organization-id': 'other' },
                labels
            )
        ).toBe(false)
        expect(hasManagedDatabaseOwnership(null, labels)).toBe(false)
    })

    it('binds Kubernetes and Nomad namespaces and refuses mismatches', () => {
        expect(boundKubernetesNamespace({})).toBe('default')
        expect(
            boundKubernetesNamespace({
                configuredNamespace: 'prod',
                requestedNamespace: 'prod',
            })
        ).toBe('prod')
        expect(() =>
            boundKubernetesNamespace({
                configuredNamespace: 'prod',
                requestedNamespace: 'staging',
            })
        ).toThrow(ManagedDatabaseRuntimeRefusedError)
        expect(() =>
            boundKubernetesNamespace({ requestedNamespace: 'Bad_Name' })
        ).toThrow(ManagedDatabaseRuntimeRefusedError)
        expect(boundNomadNamespace({})).toBeNull()
        expect(
            boundNomadNamespace({
                configuredNamespace: 'prod',
                requestedNamespace: 'prod',
            })
        ).toBe('prod')
        expect(() =>
            boundNomadNamespace({
                configuredNamespace: 'prod',
                requestedNamespace: 'other',
            })
        ).toThrow(ManagedDatabaseRuntimeRefusedError)
    })

    it('hashes canonical requests deterministically without secrets', () => {
        expect(canonicalJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}')
        const first = managedDatabaseRuntimeRequestHash({
            operation: 'provision',
            organizationId: 'org',
            managedDatabaseId: DB_ID,
            provider: 'kubernetes',
        })
        const second = managedDatabaseRuntimeRequestHash({
            provider: 'kubernetes',
            managedDatabaseId: DB_ID,
            organizationId: 'org',
            operation: 'provision',
        })
        expect(first).toBe(second)
        expect(first).not.toContain('SUPER-SECRET')
        expect(
            managedDatabaseRuntimeRequestHash({
                operation: 'delete',
                organizationId: 'org',
                managedDatabaseId: DB_ID,
                provider: 'kubernetes',
            })
        ).not.toBe(first)
    })

    it('builds Kubernetes StatefulSet, Service, Secret and PVC with redacted spec hash', () => {
        const manifests = buildKubernetesManagedDatabaseManifests({
            database,
            namespace: 'prod',
            storageClass: 'fast-ssd',
        })
        expect(manifests.externalName).toBe(
            managedDatabaseRuntimeExternalName(DB_ID)
        )
        expect(manifests.secret.metadata).toMatchObject({ namespace: 'prod' })
        expect(manifests.secret.stringData).toMatchObject({
            POSTGRES_PASSWORD: 'SUPER-SECRET',
        })
        expect(manifests.service.spec).toMatchObject({ clusterIP: 'None' })
        expect(manifests.pvc.spec).toMatchObject({
            storageClassName: 'fast-ssd',
        })
        expect(manifests.statefulSet.metadata).toMatchObject({
            name: manifests.externalName,
            namespace: 'prod',
        })
        const statefulSpec = manifests.statefulSet.spec as Record<
            string,
            unknown
        >
        expect(statefulSpec.replicas).toBe(1)
        expect(JSON.stringify(manifests.statefulSet)).not.toContain(
            'SUPER-SECRET'
        )
        expect(manifests.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(manifests.specHash).not.toContain('SUPER-SECRET')
    })

    it('builds a Nomad job with secret env at transport time and redacted spec hash', () => {
        const built = buildNomadManagedDatabaseJob({
            database,
            namespace: 'prod',
            datacenter: 'dc1',
            hostVolume: 'db-data',
        })
        const job = built.job as Record<string, unknown>
        expect(job.Meta).toMatchObject({
            'deployer-managed-database-id': DB_ID,
        })
        expect(JSON.stringify(job)).toContain('SUPER-SECRET')
        expect(built.specHash).toMatch(/^[0-9a-f]{64}$/)
        expect(built.specHash).not.toContain('SUPER-SECRET')
        expect(JSON.stringify(job)).toContain('db-data')
    })

    it('parses cloud status truthfully without inventing active', () => {
        expect(parseKubernetesManagedDatabaseStatus(null)).toMatchObject({
            status: 'unknown',
        })
        expect(
            parseKubernetesManagedDatabaseStatus({
                metadata: { name: 'db', uid: 'u1', generation: 2 },
                spec: { replicas: 1 },
                status: { readyReplicas: 0, observedGeneration: 2 },
            })
        ).toMatchObject({
            status: 'pending',
            externalUid: 'u1',
            externalGeneration: 2,
        })
        expect(
            parseKubernetesManagedDatabaseStatus({
                metadata: { name: 'db', uid: 'u1', generation: 2 },
                spec: { replicas: 1 },
                status: {
                    readyReplicas: 1,
                    updatedReplicas: 1,
                    observedGeneration: 2,
                    currentRevision: 'r1',
                    updateRevision: 'r1',
                },
            })
        ).toMatchObject({ status: 'active' })
        expect(
            parseKubernetesManagedDatabaseStatus({
                metadata: { name: 'db', uid: 'u1', generation: 2 },
                spec: { replicas: 1 },
                status: {
                    readyReplicas: 0,
                    conditions: [
                        { type: 'Failed', status: 'True', message: 'boom' },
                    ],
                },
            })
        ).toMatchObject({ status: 'failed', error: 'boom' })
        expect(
            parseNomadManagedDatabaseStatus({ job: null, allocations: [] })
        ).toMatchObject({ status: 'unknown' })
        expect(
            parseNomadManagedDatabaseStatus({
                job: { ID: 'db', Status: 'running', ModifyIndex: 7 },
                allocations: [
                    {
                        ID: 'a1',
                        ClientStatus: 'running',
                        DesiredStatus: 'run',
                        ModifyTime: 1,
                    },
                ],
            })
        ).toMatchObject({
            status: 'active',
            externalUid: '7',
            externalGeneration: 7,
        })
        expect(
            parseNomadManagedDatabaseStatus({
                job: { ID: 'db', Status: 'pending' },
                allocations: [
                    {
                        ID: 'a1',
                        ClientStatus: 'failed',
                        DesiredStatus: 'run',
                        ModifyTime: 1,
                    },
                ],
            })
        ).toMatchObject({ status: 'failed' })
        expect(
            parseNomadManagedDatabaseStatus({
                job: { ID: 'db', Status: 'running' },
                allocations: [],
            })
        ).toMatchObject({ status: 'pending' })
    })
})
