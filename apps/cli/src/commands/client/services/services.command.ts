import { Context, Effect, Schema } from 'effect'

import {
    argument,
    defaultOption,
    defineCommand,
    defineCommandGroup,
    optionalOption,
    requiredOption,
    schemaDecoder,
} from '../../../runtime/command/typed-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'

import { ServicesCommandService } from './services.service'

import type { CliCommandGroup } from '../../../runtime/command/typed-command'

const string = schemaDecoder(Schema.String)
const nonNegativeInteger = schemaDecoder(
    Schema.NumberFromString.pipe(
        Schema.decodeTo(Schema.Int),
        Schema.check(Schema.isGreaterThanOrEqualTo(0))
    )
)
const pageSize = schemaDecoder(
    Schema.NumberFromString.pipe(
        Schema.decodeTo(Schema.Int),
        Schema.check(
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(100)
        )
    )
)
const servicePort = schemaDecoder(
    Schema.NumberFromString.pipe(
        Schema.decodeTo(Schema.Int),
        Schema.check(
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(65535)
        )
    )
)
const serviceKind = schemaDecoder(
    Schema.Literals(['application', 'worker', 'database'])
)
const serviceSource = schemaDecoder(Schema.Literals(['git', 'image']))

const servicesCommandTree = defineCommandGroup({
    name: 'services',
    description: 'Manage application services',
    commands: [
        defineCommand({
            name: 'list',
            description: 'List services, optionally narrowed to one project',
            args: [] as const,
            options: {
                project: optionalOption(
                    '--project <id>',
                    'Only services of this project',
                    string
                ),
                limit: defaultOption(
                    '--limit <count>',
                    'Page size (1-100, default 20)',
                    pageSize,
                    20
                ),
                offset: defaultOption(
                    '--offset <count>',
                    'Rows to skip (default 0)',
                    nonNegativeInteger,
                    0
                ),
            },
            execute: ({ options }) =>
                Effect.gen(function* () {
                    const service = yield* ServicesCommandService
                    return yield* service.list({
                        ...(options.project === undefined
                            ? {}
                            : { projectId: options.project }),
                        limit: options.limit,
                        offset: options.offset,
                    })
                }),
        }),
        defineCommand({
            name: 'create',
            description: 'Create a service in a group',
            args: [argument('name', 'Service name', string)] as const,
            options: {
                group: requiredOption(
                    '--group <id>',
                    'Group (project) the service lives in',
                    string
                ),
                source: defaultOption(
                    '--source <source>',
                    'git | image (default image)',
                    serviceSource,
                    'image'
                ),
                repository: optionalOption(
                    '--repository <url>',
                    'Git repository URL (git services)',
                    string
                ),
                image: optionalOption(
                    '--image <image>',
                    'Container image reference (image services)',
                    string
                ),
                branch: optionalOption(
                    '--branch <name>',
                    'Git branch (git services)',
                    string
                ),
                port: optionalOption(
                    '--port <port>',
                    'Container port',
                    servicePort
                ),
                kind: defaultOption(
                    '--kind <kind>',
                    'application | worker | database',
                    serviceKind,
                    'application'
                ),
            },
            execute: ({ args, options }) =>
                Effect.gen(function* () {
                    const [name] = args
                    if (
                        options.source === 'git' &&
                        options.repository === undefined
                    ) {
                        return yield* new CommandUsageError([
                            {
                                path: ['options', 'repository'],
                                message:
                                    '--repository is required for a git service',
                            },
                        ])
                    }
                    if (
                        options.source === 'image' &&
                        options.image === undefined
                    ) {
                        return yield* new CommandUsageError([
                            {
                                path: ['options', 'image'],
                                message:
                                    '--image is required for an image service',
                            },
                        ])
                    }

                    const service = yield* ServicesCommandService
                    return yield* service.create({
                        name,
                        groupId: options.group,
                        source: options.source,
                        ...(options.repository === undefined
                            ? {}
                            : { repositoryUrl: options.repository }),
                        ...(options.image === undefined
                            ? {}
                            : { image: options.image }),
                        ...(options.branch === undefined
                            ? {}
                            : { branch: options.branch }),
                        ...(options.port === undefined
                            ? {}
                            : { port: options.port }),
                        kind: options.kind,
                    })
                }),
        }),
        defineCommand({
            name: 'redeploy',
            description: 'Start a new release of one service',
            args: [argument('serviceId', 'Service id', string)] as const,
            options: {
                environment: optionalOption(
                    '--environment <name>',
                    'Release into this environment (name, slug or id)',
                    string
                ),
            },
            execute: ({ args, options }) =>
                Effect.gen(function* () {
                    const [serviceId] = args
                    const service = yield* ServicesCommandService
                    return yield* service.redeploy({
                        serviceId,
                        ...(options.environment === undefined
                            ? {}
                            : { environment: options.environment }),
                    })
                }),
        }),
    ],
})

export type ServicesCommandsShape = {
    readonly definition: CliCommandGroup
}

class ServicesCommandsImpl implements ServicesCommandsShape {
    readonly definition = servicesCommandTree
}

/** The typed command tree is exposed as a regular Effect service. */
export class ServicesCommands extends Context.Service<
    ServicesCommands,
    ServicesCommandsShape
>()('cli/commands/ServicesCommands') {
    static readonly live = ServicesCommandsImpl
}
