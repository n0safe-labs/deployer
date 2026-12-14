import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { ServiceList } from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { BffEffectClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

export type ServicesListOptions = {
    readonly projectId?: string
    readonly limit: number
    readonly offset: number
}

export type ServicesRedeployOptions = {
    readonly serviceId: string
    readonly environment?: string
}

export type ServiceCreateOptions = {
    readonly name: string
    readonly groupId: string
    readonly source: 'git' | 'image'
    readonly repositoryUrl?: string
    readonly image?: string
    readonly branch?: string
    readonly port?: number
    readonly kind?: 'application' | 'worker' | 'database'
}

export type ServiceCreated = {
    readonly id: string
    readonly name: string
}

export type ServicesCommandServiceShape = {
    readonly list: (
        options: ServicesListOptions
    ) => Effect.Effect<
        CommandResult<ServiceList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: (
        options: ServiceCreateOptions
    ) => Effect.Effect<
        CommandResult<ServiceCreated>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly redeploy: (options: ServicesRedeployOptions) => Effect.Effect<
        CommandResult<{
            readonly releaseId: string
            readonly status: string
            readonly message: string
        }>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ServicesCommandServiceImpl implements ServicesCommandServiceShape {
    list(
        options: ServicesListOptions
    ): ReturnType<ServicesCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const page = yield* client.services.list({
                query: {
                    limit: options.limit,
                    offset: options.offset,
                    ...(options.projectId === undefined
                        ? {}
                        : {
                              filter: {
                                  projectId: {
                                      operator: 'eq',
                                      value: options.projectId,
                                  },
                              },
                          }),
                },
            })
            return {
                data: page,
                human: renderServices(page),
            }
        }).pipe(Effect.withSpan('cli.services.list'))
    }

    create(
        options: ServiceCreateOptions
    ): ReturnType<ServicesCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const created = yield* client.services.create({
                name: options.name,
                groupId: options.groupId,
                source: options.source,
                ...(options.repositoryUrl === undefined
                    ? {}
                    : { repositoryUrl: options.repositoryUrl }),
                ...(options.image === undefined
                    ? {}
                    : { image: options.image }),
                ...(options.branch === undefined
                    ? {}
                    : { branch: options.branch }),
                ...(options.port === undefined ? {} : { port: options.port }),
                ...(options.kind === undefined ? {} : { kind: options.kind }),
            })
            return {
                data: created,
                human: `Created service ${created.name} (${created.id}).`,
            }
        }).pipe(Effect.withSpan('cli.services.create'))
    }

    redeploy(
        options: ServicesRedeployOptions
    ): ReturnType<ServicesCommandServiceShape['redeploy']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const environmentId =
                options.environment === undefined
                    ? yield* resolveDefaultEnvironmentId(
                          client,
                          options.serviceId
                      )
                    : yield* resolveEnvironmentId(
                          client,
                          options.serviceId,
                          options.environment
                      )
            const result = yield* client.releases.trigger({
                serviceId: options.serviceId,
                environmentId,
            })
            return {
                data: result,
                human: `${result.releaseId}  ${result.status}  ${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.services.redeploy'))
    }
}

const uuid = z.uuid()

/**
 * The service's default deploy target: production when it exists, otherwise the
 * first active stable environment. The trigger contract requires an environment
 * id, so a CLI redeploy without `--environment` must resolve one rather than omit it.
 */
export function resolveDefaultEnvironmentId(
    client: BffEffectClient,
    serviceId: string
): Effect.Effect<string, CommandError> {
    return Effect.gen(function* () {
        const page = yield* client.services.environments({
            params: { serviceId },
        })
        const target =
            page.environments.find(
                (environment) =>
                    environment.active && environment.name === 'production'
            ) ??
            page.environments.find(
                (environment) =>
                    environment.active && environment.kind === 'stable'
            ) ??
            page.environments.find((environment) => environment.active)
        if (target === undefined) {
            return yield* new CliError({
                code: 'ENVIRONMENT_NOT_FOUND',
                exitCode: 1,
                reason: `service ${serviceId} has no active environment to deploy to`,
                hint: 'Create an environment for the service, or pass --environment <id>.',
            })
        }
        return target.id
    })
}

export function resolveEnvironmentId(
    client: BffEffectClient,
    serviceId: string,
    value: string
): Effect.Effect<string, CommandError> {
    return Effect.gen(function* () {
        if (uuid.safeParse(value).success) return value
        const page = yield* client.services.environments({
            params: { serviceId },
        })
        const match = page.environments.find(
            (environment) =>
                environment.name === value || environment.slug === value
        )
        if (match === undefined) {
            return yield* new CliError({
                code: 'ENVIRONMENT_NOT_FOUND',
                exitCode: 1,
                reason: `service ${serviceId} has no environment named "${value}"`,
                hint: 'Pass the environment id, or run `deployer deployments list --service <id>` to see environments.',
            })
        }
        return match.id
    })
}

export function renderServices(page: ServiceList): string {
    if (page.data.length === 0) return 'No services.'
    const lines = page.data.map((service) => {
        const release =
            service.latestRelease === null
                ? 'no releases'
                : `${service.latestRelease.status} (${service.latestRelease.id})`
        return `${service.id}  ${service.name}  ${service.type}  ${release}`
    })
    lines.push(`Total: ${String(page.meta.total)}`)
    return lines.join('\n')
}

export class ServicesCommandService extends Context.Service<
    ServicesCommandService,
    ServicesCommandServiceShape
>()('cli/commands/ServicesCommandService') {
    static readonly live = ServicesCommandServiceImpl
}
