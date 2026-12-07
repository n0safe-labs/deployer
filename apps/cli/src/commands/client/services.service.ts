import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { ServiceList } from '@deployer/bff-contracts'

import { BffClient } from '../../client/bff-client'
import { CliError } from '../../runtime/errors'

import type { BffEffectClient } from '../../client/bff-client'
import type { CredentialStore } from '../../client/credential-store'
import type { CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

export type ServicesListOptions = {
    readonly projectId?: string
    readonly limit: number
    readonly offset: number
}

export type ServicesRedeployOptions = {
    readonly serviceId: string
    readonly environment?: string
}

export type ServicesCommandServiceShape = {
    readonly list: (
        options: ServicesListOptions
    ) => Effect.Effect<
        CommandResult<ServiceList>,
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

    redeploy(
        options: ServicesRedeployOptions
    ): ReturnType<ServicesCommandServiceShape['redeploy']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const environmentId =
                options.environment === undefined
                    ? undefined
                    : yield* resolveEnvironmentId(
                          client,
                          options.serviceId,
                          options.environment
                      )
            const result = yield* client.releases.trigger({
                serviceId: options.serviceId,
                ...(environmentId === undefined ? {} : { environmentId }),
            })
            return {
                data: result,
                human: `${result.releaseId}  ${result.status}  ${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.services.redeploy'))
    }
}

const uuid = z.uuid()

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
