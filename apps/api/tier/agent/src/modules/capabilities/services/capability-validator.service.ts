import { Context, Effect } from 'effect'

import { InvalidCapabilityInput } from '../domain/errors/invalid-capability-input.error'

import type {
    CapabilityDefinition,
    CapabilityInputIssue,
} from '../domain/capability'

export type CapabilityValidatorShape = {
    readonly validate: (
        capability: CapabilityDefinition,
        args: unknown
    ) => Effect.Effect<unknown, InvalidCapabilityInput>
}

function pathOf(issue: { readonly path: readonly PropertyKey[] }): string {
    return issue.path.map((part) => String(part)).join('.')
}

/** Server-side validation against the capability's real Zod schema. */
export class CapabilityValidatorService extends Context.Service<
    CapabilityValidatorService,
    CapabilityValidatorShape
>()('agent/CapabilityValidatorService') {
    static readonly live = class CapabilityValidatorServiceImpl implements CapabilityValidatorShape {
        validate(
            capability: CapabilityDefinition,
            args: unknown
        ): Effect.Effect<unknown, InvalidCapabilityInput> {
            const parsed = capability.input.safeParse(args)
            if (parsed.success) return Effect.succeed(parsed.data)
            const issues: CapabilityInputIssue[] = parsed.error.issues
                .slice(0, 20)
                .map((issue) => ({
                    path: pathOf(issue),
                    message: issue.message,
                }))
            return Effect.fail(
                new InvalidCapabilityInput({
                    capabilityId: capability.id,
                    issues,
                })
            )
        }
    }
}
