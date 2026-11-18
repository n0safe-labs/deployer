import { describe, expect, it } from 'vitest'

import type {
    DeploymentDeadLetterJob,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'

import {
    ENVIRONMENT_VALUE_MASK,
    environmentReference,
    isEnvironmentReference,
    legacyEnvironmentValues,
    maskDeadLetterForRead,
    maskQueueJobForRead,
    referencedQueueJobPayload,
} from './environment-references'

const SECRET = 'postgres://user:s3cret@db/app'

function queueJob(
    payload: DeploymentQueueJob['payload'],
    metadata: Record<string, unknown> | null = null
): DeploymentQueueJob {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        type: 'deploy',
        status: 'queued',
        idempotencyKey: 'deploy:one',
        workerId: null,
        lockToken: null,
        payload,
        attempts: 0,
        maxAttempts: 5,
        availableAt: '2026-01-01T00:00:00.000Z',
        lastHeartbeatAt: null,
        leaseExpiresAt: null,
        connectivityStatus: null,
        startedAt: null,
        completedAt: null,
        lastError: null,
        metadata,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
    }
}

function deadLetterJob(
    payload: DeploymentDeadLetterJob['payload']
): DeploymentDeadLetterJob {
    return {
        id: '00000000-0000-4000-8000-000000000002',
        originalJobId: '00000000-0000-4000-8000-000000000001',
        idempotencyKey: 'deploy:one',
        type: 'deploy',
        payload,
        reason: 'max_attempts_exceeded',
        attempts: 5,
        maxAttempts: 5,
        lastError: 'boom',
        movedAt: '2026-01-01T00:00:00.000Z',
        movedBy: 'worker',
        replayCount: 0,
        lastReplayAt: null,
        metadata: null,
    }
}

describe('environment references (DEPLOY-023)', () => {
    it('replaces every environment value with its key reference', () => {
        const referenced = referencedQueueJobPayload({
            deploymentId: '00000000-0000-4000-8000-000000000003',
            context: {
                runtimeConfiguration: {
                    environment: {
                        DATABASE_URL: SECRET,
                        NODE_ENV: 'production',
                    },
                    environmentDomains: {
                        runtime: { DATABASE_URL: SECRET },
                        network: { DEPLOYER_NETWORK_MODE: 'bridge' },
                    },
                },
            },
        })

        expect(referenced.context).toMatchObject({
            runtimeConfiguration: {
                environment: {
                    DATABASE_URL: environmentReference('DATABASE_URL'),
                    NODE_ENV: environmentReference('NODE_ENV'),
                },
                environmentDomains: {
                    runtime: {
                        DATABASE_URL: environmentReference('DATABASE_URL'),
                    },
                    network: {
                        DEPLOYER_NETWORK_MODE: environmentReference(
                            'DEPLOYER_NETWORK_MODE'
                        ),
                    },
                },
            },
        })
        expect(JSON.stringify(referenced)).not.toContain('s3cret')
        expect(JSON.stringify(referenced)).not.toContain('bridge')
    })

    it('is idempotent and keeps the rest of the payload untouched', () => {
        const payload = {
            deploymentId: '00000000-0000-4000-8000-000000000003',
            context: {
                executionPlan: { runner: 'docker', builder: null },
                runtimeConfiguration: { environment: { TOKEN: SECRET } },
            },
        }

        const once = referencedQueueJobPayload(payload)
        expect(referencedQueueJobPayload(once)).toEqual(once)
        expect(once.context.executionPlan).toEqual({
            runner: 'docker',
            builder: null,
        })
    })

    it('drops a recorded env snapshot instead of referring to it', () => {
        const referenced = referencedQueueJobPayload({
            context: { runtimeEnvironmentVariables: { TOKEN: SECRET } },
        })

        expect(referenced.context).not.toHaveProperty(
            'runtimeEnvironmentVariables'
        )
        expect(JSON.stringify(referenced)).not.toContain('s3cret')
    })

    it('masks a legacy plaintext payload and result on read, keeping references', () => {
        const masked = maskQueueJobForRead(
            queueJob(
                {
                    deploymentId: '00000000-0000-4000-8000-000000000003',
                    context: {
                        runtimeConfiguration: {
                            environment: {
                                LEGACY: SECRET,
                                REFERRED: environmentReference('REFERRED'),
                            },
                        },
                    },
                },
                { result: { runtimeEnvironmentVariables: { TOKEN: SECRET } } }
            )
        )

        expect(masked.payload.context).toMatchObject({
            runtimeConfiguration: {
                environment: {
                    LEGACY: ENVIRONMENT_VALUE_MASK,
                    REFERRED: environmentReference('REFERRED'),
                },
            },
        })
        expect(masked.metadata).toEqual({
            result: {
                runtimeEnvironmentVariables: { TOKEN: ENVIRONMENT_VALUE_MASK },
            },
        })
        expect(JSON.stringify(masked)).not.toContain('s3cret')
    })

    it('masks a dead-letter payload on read', () => {
        const masked = maskDeadLetterForRead(
            deadLetterJob({
                context: {
                    runtimeConfiguration: { environment: { TOKEN: SECRET } },
                },
            })
        )

        expect(JSON.stringify(masked)).not.toContain('s3cret')
        expect(masked.payload.context).toMatchObject({
            runtimeConfiguration: {
                environment: { TOKEN: ENVIRONMENT_VALUE_MASK },
            },
        })
    })

    it('collects only legacy plaintext values for build-log redaction', () => {
        expect(
            legacyEnvironmentValues({
                context: {
                    runtimeConfiguration: {
                        environment: {
                            LEGACY: SECRET,
                            REFERRED: environmentReference('REFERRED'),
                        },
                    },
                },
            })
        ).toEqual([SECRET])
        expect(isEnvironmentReference(environmentReference('X'))).toBe(true)
        expect(isEnvironmentReference(SECRET)).toBe(false)
    })

    it('masks a build secret on read and redacts it from the build log (PROJ-025)', () => {
        const payload = {
            context: {
                executionPlan: {
                    buildSecrets: { NPM_TOKEN: SECRET },
                },
            },
        }
        const masked = maskQueueJobForRead(queueJob(payload))

        expect(masked.payload.context).toMatchObject({
            executionPlan: {
                buildSecrets: { NPM_TOKEN: ENVIRONMENT_VALUE_MASK },
            },
        })
        expect(JSON.stringify(masked)).not.toContain('s3cret')
        // It is a real secret, so the build log redactor must know its value.
        expect(legacyEnvironmentValues(payload)).toEqual([SECRET])
    })
})
