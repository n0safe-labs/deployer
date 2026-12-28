import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { InvalidCapabilityInput } from '../domain/errors/invalid-capability-input.error'
import { builtinCapabilities } from '../registry/builtin-capabilities'

import { CapabilityValidatorService } from './capability-validator.service'

import type { CapabilityDefinition } from '../domain/capability'

function capabilityOf(id: string): CapabilityDefinition {
    const capability = builtinCapabilities.find((item) => item.id === id)
    if (capability === undefined) throw new Error(`missing fixture ${id}`)
    return capability
}

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

const validator = new CapabilityValidatorService.live()

describe('CapabilityValidatorService', () => {
    it('parses and applies Zod defaults server-side', async () => {
        const result = await Effect.runPromise(
            validator.validate(capabilityOf('projects.list'), {})
        )
        expect(result).toEqual({ limit: 20, offset: 0 })
    })

    it('validates the capability own schema and rejects bad arguments', async () => {
        const capability = capabilityOf('projects.get')
        const failure = await failureOf(
            validator.validate(capability, { projectId: 'not-a-uuid' })
        )

        expect(failure).toBeInstanceOf(InvalidCapabilityInput)
        const invalid = failure as InvalidCapabilityInput
        expect(invalid.kind).toBe('validation')
        expect(invalid.issues.some((issue) => issue.path === 'projectId')).toBe(
            true
        )
        expect(invalid.publicMessage()).toContain('projects.get')
        expect(JSON.stringify(invalid.publicData())).not.toContain('not-a-uuid')
    })
})
