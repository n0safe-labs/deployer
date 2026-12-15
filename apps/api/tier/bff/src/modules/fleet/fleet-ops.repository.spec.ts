import { describe, expect, it } from 'vitest'

import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { isMissingRelationError } from './repositories/fleet-ops.repository'

describe('isMissingRelationError', () => {
    it('detects PostgreSQL 42P01 through nested causes', () => {
        expect(isMissingRelationError({ code: '42P01' }, [])).toBe(true)
        expect(
            isMissingRelationError(
                new Error('outer', {
                    cause: { cause: { code: '42P01' } },
                }),
                ['docker_image_security_scans']
            )
        ).toBe(true)
    })

    it('detects a missing relation named in the message', () => {
        expect(
            isMissingRelationError(
                new Error(
                    'relation "docker_event_log_policies" does not exist'
                ),
                ['docker_event_log_policies']
            )
        ).toBe(true)
        expect(
            isMissingRelationError(
                new Error('relation "other_table" does not exist'),
                ['docker_event_log_policies']
            )
        ).toBe(false)
    })

    it('unwraps StorageFailure causes', () => {
        expect(
            isMissingRelationError(
                new StorageFailure({ cause: { code: '42P01' } }),
                ['docker_image_security_scans']
            )
        ).toBe(true)
    })

    it('returns false for unrelated failures', () => {
        expect(
            isMissingRelationError(new Error('connection refused'), [
                'docker_event_log_policies',
            ])
        ).toBe(false)
    })
})
