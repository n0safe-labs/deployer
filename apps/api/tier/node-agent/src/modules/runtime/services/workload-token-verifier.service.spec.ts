/* eslint-disable turbo/no-undeclared-env-vars -- the spec saves/restores the runtime token-file env var it isolates; it is a runtime input, not a build variable */
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { UnixAuthError } from '@deployer/effect-unix'

import { NodeIdentity } from '../../mesh/services/node-identity.service'

import {
    WorkloadTokenVerifier,
    type WorkloadTokenRecord,
} from './workload-token-verifier.service'

const FAR_FUTURE = 4_102_444_800_000
const IN_THE_PAST = 1_577_836_800_000

const sha256 = (token: string): string =>
    createHash('sha256').update(token).digest('hex')

const validEntry: WorkloadTokenRecord = {
    tokenHash: sha256('test-token'),
    workloadId: 'wl-api',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

const noNodeEntry: WorkloadTokenRecord = {
    tokenHash: sha256('no-node-token'),
    workloadId: 'wl-no-node',
    serviceId: 'worker',
    deploymentId: 'dep-2',
    projectId: 'proj-1',
    environment: 'production',
    scopes: ['identity'],
    expiresAt: FAR_FUTURE,
}

const expiredEntry: WorkloadTokenRecord = {
    tokenHash: sha256('expired-token'),
    workloadId: 'wl-expired',
    serviceId: 'api',
    deploymentId: 'dep-3',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity'],
    expiresAt: IN_THE_PAST,
}

const otherNodeEntry: WorkloadTokenRecord = {
    tokenHash: sha256('other-node-token'),
    workloadId: 'wl-other-node',
    serviceId: 'api',
    deploymentId: 'dep-4',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-b',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

const entries: readonly WorkloadTokenRecord[] = [
    validEntry,
    noNodeEntry,
    expiredEntry,
    otherNodeEntry,
]

describe('WorkloadTokenVerifier', () => {
    let tempDir = ''
    let validTokensFile = ''
    let brokenTokensFile = ''
    let savedTokensFile: string | undefined

    beforeAll(() => {
        savedTokensFile = process.env.NODE_AGENT_RUNTIME_TOKENS_FILE
        // The verifier is always handed its file explicitly below; clearing
        // any ambient pin just keeps a stray env value from mattering.
        Reflect.deleteProperty(process.env, 'NODE_AGENT_RUNTIME_TOKENS_FILE')

        tempDir = mkdtempSync(join(tmpdir(), 'node-agent-runtime-'))
        validTokensFile = join(tempDir, 'tokens.json')
        writeFileSync(validTokensFile, JSON.stringify(entries))
        brokenTokensFile = join(tempDir, 'broken.json')
        writeFileSync(brokenTokensFile, 'not json')
    })

    afterAll(() => {
        if (savedTokensFile === undefined) {
            Reflect.deleteProperty(
                process.env,
                'NODE_AGENT_RUNTIME_TOKENS_FILE'
            )
        } else {
            process.env.NODE_AGENT_RUNTIME_TOKENS_FILE = savedTokensFile
        }
        if (tempDir) {
            rmSync(tempDir, { recursive: true, force: true })
        }
    })

    const verifyEffect = (
        token: string | undefined,
        nodeId = 'node-a',
        file: string = validTokensFile
    ) =>
        new WorkloadTokenVerifier(file)
            .verify({
                token,
                headers: {},
                signal: new AbortController().signal,
            })
            .pipe(Effect.provideService(NodeIdentity, { nodeId }))

    const verify = (
        token: string | undefined,
        nodeId = 'node-a',
        file: string = validTokensFile
    ) => Effect.runPromise(verifyEffect(token, nodeId, file))

    const verifyFailure = async (
        token: string | undefined,
        nodeId = 'node-a',
        file: string = validTokensFile
    ): Promise<UnixAuthError> => {
        const error = await Effect.runPromise(
            Effect.flip(verifyEffect(token, nodeId, file))
        )
        expect(error).toBeInstanceOf(UnixAuthError)
        return error
    }

    it('returns the principal for a valid token pinned to this node', async () => {
        await expect(verify('test-token')).resolves.toEqual({
            workloadId: 'wl-api',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            expiresAt: FAR_FUTURE,
        })
    })

    it('falls back to the identity node when the entry pins no node', async () => {
        await expect(verify('no-node-token')).resolves.toEqual({
            workloadId: 'wl-no-node',
            serviceId: 'worker',
            deploymentId: 'dep-2',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity'],
            expiresAt: FAR_FUTURE,
        })
    })

    it('rejects an unknown token with 401 UNAUTHENTICATED', async () => {
        const error = await verifyFailure('wrong-token')

        expect(error.status).toBe(401)
        expect(error.code).toBe('UNAUTHENTICATED')
    })

    it('rejects a missing token with 401 UNAUTHENTICATED', async () => {
        const error = await verifyFailure(undefined)

        expect(error.status).toBe(401)
        expect(error.code).toBe('UNAUTHENTICATED')
    })

    it('rejects an expired token with 401 UNAUTHENTICATED', async () => {
        const error = await verifyFailure('expired-token')

        expect(error.status).toBe(401)
        expect(error.code).toBe('UNAUTHENTICATED')
    })

    it('rejects a token pinned to another node with 401 UNAUTHENTICATED', async () => {
        const error = await verifyFailure('other-node-token', 'node-a')

        expect(error.status).toBe(401)
        expect(error.code).toBe('UNAUTHENTICATED')
    })

    it('fails with 500 WORKLOAD_TOKENS_UNAVAILABLE when the registry file is missing', async () => {
        const error = await verifyFailure(
            'test-token',
            'node-a',
            join(tempDir, 'does-not-exist.json')
        )

        expect(error.status).toBe(500)
        expect(error.code).toBe('WORKLOAD_TOKENS_UNAVAILABLE')
    })

    it('fails with 500 WORKLOAD_TOKENS_UNAVAILABLE when the registry is unparseable', async () => {
        const error = await verifyFailure(
            'test-token',
            'node-a',
            brokenTokensFile
        )

        expect(error.status).toBe(500)
        expect(error.code).toBe('WORKLOAD_TOKENS_UNAVAILABLE')
    })
})
