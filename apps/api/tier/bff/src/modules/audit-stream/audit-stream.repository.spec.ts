import { describe, expect, it } from 'vitest'

import {
    AuditSiemRepository,
    type AuditSiemRepositoryShape,
} from './audit-stream.port'
import { AuditSiemRepositoryImpl } from './audit-stream.repository'

const REPOSITORY_METHODS: readonly (keyof AuditSiemRepositoryShape)[] = [
    'listSinks',
    'findSinkById',
    'findSinkCredentialById',
    'findSinkByName',
    'insertSink',
    'updateSink',
    'setSinkEnabled',
    'deleteSink',
    'setSinkTestResult',
    'rotateSinkCredential',
    'ensureCheckpoints',
    'listCheckpoints',
    'claimDueCheckpoint',
    'idleCheckpoint',
    'advanceCheckpointWithoutDelivery',
    'completeCheckpointSuccess',
    'recordCheckpointFailure',
    'listDeliveries',
]

describe('AuditSiemRepository', () => {
    it('implements the full repository port and registers its Effect service tag', () => {
        const impl = new AuditSiemRepositoryImpl()
        for (const method of REPOSITORY_METHODS) {
            expect(typeof impl[method], method).toBe('function')
        }
        expect(AuditSiemRepository).toBeDefined()
        expect(typeof AuditSiemRepository).toBe('function')
    })
})
