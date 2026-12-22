import { describe, expect, it } from 'vitest'

import {
    authorizationMatrix,
    controllerDeclarations,
    matrixViolations,
} from '@deployer/nest-effect'

import { GuardrailController } from './guardrail.controller'

const declarations = controllerDeclarations(
    new GuardrailController(),
    'guardrail'
)

const descriptorOf = (path: string) =>
    declarations.find((declaration) => declaration.path === path)?.descriptor

const permissionsOf = (path: string): readonly string[] => {
    const descriptor = descriptorOf(path)
    return descriptor?.kind === 'required'
        ? descriptor.requirements.map((requirement) => requirement.permission)
        : []
}

describe('GuardrailController access declarations', () => {
    it('mounts every guardrail procedure with exactly one access middleware', () => {
        expect(
            declarations.map((declaration) => declaration.path).sort()
        ).toEqual(
            [
                'guardrail.createPolicy',
                'guardrail.decisionLog',
                'guardrail.deletePolicy',
                'guardrail.evaluate',
                'guardrail.explain',
                'guardrail.getPolicy',
                'guardrail.listPolicies',
                'guardrail.signedPolicyBundle',
                'guardrail.updatePolicy',
                'guardrail.verifyPolicyBundle',
            ].sort()
        )
    })

    it('guards policy CRUD with role read/write vocabulary', () => {
        expect(permissionsOf('guardrail.listPolicies')).toEqual(['role:read'])
        expect(permissionsOf('guardrail.getPolicy')).toEqual(['role:read'])
        expect(permissionsOf('guardrail.createPolicy')).toEqual(['role:write'])
        expect(permissionsOf('guardrail.updatePolicy')).toEqual(['role:write'])
        expect(permissionsOf('guardrail.deletePolicy')).toEqual(['role:write'])
        expect(permissionsOf('guardrail.explain')).toEqual(['role:read'])
        expect(permissionsOf('guardrail.signedPolicyBundle')).toEqual([
            'role:read',
        ])
        expect(permissionsOf('guardrail.verifyPolicyBundle')).toEqual([
            'role:read',
        ])
        expect(permissionsOf('guardrail.decisionLog')).toEqual(['role:read'])
    })

    it('makes evaluate self-scoped so the actor comes from CurrentActor', () => {
        const descriptor = descriptorOf('guardrail.evaluate')
        expect(descriptor?.kind).toBe('self')
        if (descriptor?.kind === 'self') {
            expect(descriptor.reason).toContain('CurrentActor')
        }
    })

    it('has no authorization-matrix violation for mutating routes', () => {
        const rows = authorizationMatrix(declarations)
        expect(rows.map((row) => row.path)).toEqual([
            'guardrail.createPolicy',
            'guardrail.updatePolicy',
            'guardrail.deletePolicy',
        ])
        expect(matrixViolations(rows)).toEqual([])
    })
})
