import { Context, Effect } from 'effect'

import type {
    MfaPolicyView,
    OrganizationMfaPolicyView,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type MfaPolicyFactor = MfaPolicyView['factor']

export type SecurityMfaShowOptions = {
    readonly organizationId?: string
}

export type SecurityMfaSetOptions = {
    readonly enabled: boolean
    readonly factor: MfaPolicyFactor
    readonly roles: readonly string[]
    readonly projects: readonly string[]
    readonly organizationId?: string
}

export type SecurityMfaResetOptions = {
    readonly organizationId: string
}

export type SecurityMfaPolicyResult = MfaPolicyView | OrganizationMfaPolicyView

export type SecurityCommandServiceShape = {
    readonly mfaShow: (
        options: SecurityMfaShowOptions
    ) => Effect.Effect<
        CommandResult<SecurityMfaPolicyResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly mfaSet: (
        options: SecurityMfaSetOptions
    ) => Effect.Effect<
        CommandResult<SecurityMfaPolicyResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly mfaReset: (
        options: SecurityMfaResetOptions
    ) => Effect.Effect<
        CommandResult<OrganizationMfaPolicyView>,
        CommandError,
        BffClient | CredentialStore
    >
}

class SecurityCommandServiceImpl implements SecurityCommandServiceShape {
    mfaShow(
        options: SecurityMfaShowOptions
    ): ReturnType<SecurityCommandServiceShape['mfaShow']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            if (options.organizationId === undefined) {
                const policy = yield* client.identitySso.securityPolicy.get({})
                return {
                    data: policy,
                    human: renderMfaPolicy('Platform MFA policy', policy),
                }
            }
            const view =
                yield* client.identitySso.securityPolicy.getOrganization({
                    params: { organizationId: options.organizationId },
                })
            return {
                data: view,
                human: renderOrganizationMfaPolicy(view),
            }
        }).pipe(Effect.withSpan('cli.security.mfa-show'))
    }

    mfaSet(
        options: SecurityMfaSetOptions
    ): ReturnType<SecurityCommandServiceShape['mfaSet']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const body = {
                enabled: options.enabled,
                factor: options.factor,
                roles: [...options.roles],
                projects: [...options.projects],
            }
            if (options.organizationId === undefined) {
                const policy =
                    yield* client.identitySso.securityPolicy.update(body)
                return {
                    data: policy,
                    human: `Updated platform MFA policy.\n${renderMfaPolicy('Platform MFA policy', policy)}`,
                }
            }
            const view =
                yield* client.identitySso.securityPolicy.updateOrganization({
                    params: { organizationId: options.organizationId },
                    body,
                })
            return {
                data: view,
                human: `Updated MFA policy for organization ${options.organizationId}.\n${renderOrganizationMfaPolicy(view)}`,
            }
        }).pipe(Effect.withSpan('cli.security.mfa-set'))
    }

    mfaReset(
        options: SecurityMfaResetOptions
    ): ReturnType<SecurityCommandServiceShape['mfaReset']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const view =
                yield* client.identitySso.securityPolicy.clearOrganization({
                    params: { organizationId: options.organizationId },
                })
            return {
                data: view,
                human: `Cleared MFA policy override for organization ${view.organizationId}.\n${renderOrganizationMfaPolicy(view)}`,
            }
        }).pipe(Effect.withSpan('cli.security.mfa-reset'))
    }
}

function when(value: Date | string | null): string {
    if (value === null) return 'never'
    return value instanceof Date ? value.toISOString() : value
}

function renderMfaPolicy(title: string, policy: MfaPolicyView): string {
    return [
        title,
        `Enabled: ${policy.enabled ? 'yes' : 'no'}`,
        `Factor: ${policy.factor}`,
        `Roles: ${policy.roles.length === 0 ? 'all roles' : policy.roles.join(', ')}`,
        `Projects: ${policy.projects.length === 0 ? 'all projects' : policy.projects.join(', ')}`,
        `Updated: ${when(policy.updatedAt)}${policy.updatedBy === null ? '' : ` by ${policy.updatedBy}`}`,
    ].join('\n')
}

function renderOrganizationMfaPolicy(view: OrganizationMfaPolicyView): string {
    const lines = [`Organization: ${view.organizationId}`]
    lines.push(
        view.platform === null
            ? 'Platform policy: not set'
            : renderMfaPolicy('Platform policy', view.platform)
    )
    lines.push(
        view.organization === null
            ? 'Organization override: none (inherits platform)'
            : renderMfaPolicy('Organization override', view.organization)
    )
    lines.push(renderMfaPolicy('Effective policy', view.effective))
    return lines.join('\n')
}

export class SecurityCommandService extends Context.Service<
    SecurityCommandService,
    SecurityCommandServiceShape
>()('cli/commands/SecurityCommandService') {
    static readonly live = SecurityCommandServiceImpl
}
