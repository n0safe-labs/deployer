import { describe, expect, it } from 'vitest'

import {
    domainSetupSteps,
    verificationRecordFor,
    verificationRecordName,
} from '../verification-record'

describe('verification record', () => {
    it('uses the per-domain owner name for TXT and the shared name for CNAME', () => {
        expect(verificationRecordName('app.example.com', 'txt_record')).toBe(
            '_deployer-verify.app.example.com'
        )
        expect(verificationRecordName('app.example.com', 'cname_record')).toBe(
            '_deployer-verify'
        )
    })

    it('builds the record the operator copies, or null without a token', () => {
        expect(
            verificationRecordFor('example.com', 'txt_record', 'token-1')
        ).toEqual({
            type: 'TXT',
            name: '_deployer-verify.example.com',
            value: 'token-1',
        })
        expect(
            verificationRecordFor('example.com', 'cname_record', 'token-1')
        ).toEqual({
            type: 'CNAME',
            name: '_deployer-verify',
            value: 'token-1',
        })
        expect(verificationRecordFor('example.com', 'txt_record', null)).toBe(
            null
        )
    })
})

describe('domainSetupSteps', () => {
    it('ticks the first two steps only once verified', () => {
        expect(domainSetupSteps('pending').map((s) => s.state)).toEqual([
            'current',
            'todo',
            'todo',
        ])
        expect(domainSetupSteps('verified').map((s) => s.state)).toEqual([
            'done',
            'done',
            'current',
        ])
        expect(domainSetupSteps('failed').map((s) => s.state)).toEqual([
            'current',
            'todo',
            'todo',
        ])
    })
})
