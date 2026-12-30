import z from 'zod/v4'

import {
    EXTENSION_ID,
    EXTENSION_KINDS,
    RUNTIME_CLASSES,
    type ContributionKind,
} from './kinds'

export { EXTENSION_ID, FIRST_PARTY_PUBLISHER } from './kinds'

export const extensionIdSchema = z.string().min(3).max(96).regex(EXTENSION_ID)
export const extensionKindSchema = z.enum(EXTENSION_KINDS)
export const runtimeClassSchema = z.enum(RUNTIME_CLASSES)
export const extensionVersionSchema = z
    .string()
    .regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)

const accessScopeSchema = z.enum([
    'platform',
    'project',
    'environment',
    'service',
    'node',
])

const contributionBase = {
    id: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[a-z0-9][a-z0-9-]*$/),
    label: z.string().min(1).max(80),
    description: z.string().max(400).optional(),
}

const jsonValueSchema: z.ZodType = z.lazy(() =>
    z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.array(jsonValueSchema),
        z.record(z.string(), jsonValueSchema),
    ])
)

/** Closed predicate subset used by extension config checks (doc 20 §20.3.3). */
export const settingConditionSchema: z.ZodType = z.lazy(() =>
    z.union([
        z.strictObject({ all: z.array(settingConditionSchema) }),
        z.strictObject({ any: z.array(settingConditionSchema) }),
        z.strictObject({ not: settingConditionSchema }),
        z.strictObject({
            op: z.enum(['eq', 'ne']),
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
            key: z.string().min(1),
            value: jsonValueSchema,
        }),
        z.strictObject({
            op: z.literal('in'),
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
            key: z.string().min(1),
            values: z.array(jsonValueSchema),
        }),
        z.strictObject({
            op: z.enum(['set', 'unset', 'truthy', 'falsy']),
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
            key: z.string().min(1),
        }),
        z.strictObject({
            op: z.enum(['lt', 'lte', 'gt', 'gte']),
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
            key: z.string().min(1),
            value: z.union([z.string(), z.number()]),
        }),
        z.strictObject({
            op: z.literal('matches'),
            key: z.string().min(1),
            pattern: z.string(),
        }),
        z.strictObject({
            op: z.literal('count'),
            key: z.string().min(1),
            cmp: z.enum(['eq', 'ne', 'lt', 'lte', 'gt', 'gte']),
            value: z.number(),
        }),
        z.strictObject({
            op: z.literal('same'),
            keys: z.array(z.string().min(1)).length(2),
        }),
        z.strictObject({
            op: z.literal('requires-key'),
            key: z.string().min(1),
            when: settingConditionSchema,
        }),
        z.strictObject({
            op: z.enum([
                'env-kind',
                'runner',
                'builder',
                'stack',
                'primitive',
                'provider',
            ]),
            values: z.array(z.string()),
        }),
        z.strictObject({
            op: z.literal('has-provider'),
            provider: z.string().min(1),
        }),
        z.strictObject({
            op: z.literal('is-group'),
            value: z.boolean(),
        }),
        z.strictObject({
            op: z.literal('is-service'),
            value: z.boolean(),
        }),
    ])
)

export const schemaOptionSchema = z.strictObject({
    value: z.string(),
    label: z.string(),
    hint: z.string().optional(),
})

const settingOptionSourceSchema = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('static'),
        options: z.array(schemaOptionSchema),
    }),
    z.strictObject({
        kind: z.literal('provider'),
        provider: z.enum([
            'dns',
            'registry',
            'git',
            'secrets',
            'notification',
            'certificate',
        ]),
    }),
    z.strictObject({ kind: z.literal('environment-kinds') }),
    z.strictObject({ kind: z.literal('environments') }),
    z.strictObject({ kind: z.literal('preview-baselines') }),
    z.strictObject({ kind: z.literal('regions') }),
    z.strictObject({ kind: z.literal('owners') }),
    z.strictObject({ kind: z.literal('roles') }),
])

const settingTextFormatSchema = z.enum([
    'domain',
    'hostname',
    'url-pattern',
    'cidr',
    'email',
    'slug',
    'env-name',
    'label',
    'text',
])

export const settingControlSchema = z.discriminatedUnion('type', [
    z.strictObject({
        type: z.literal('toggle'),
        onLabel: z.string().optional(),
        offLabel: z.string().optional(),
    }),
    z.strictObject({
        type: z.literal('select'),
        source: settingOptionSourceSchema.optional(),
        options: z.array(schemaOptionSchema).optional(),
    }),
    z.strictObject({
        type: z.literal('multiselect'),
        source: settingOptionSourceSchema.optional(),
        options: z.array(schemaOptionSchema).optional(),
        max: z.number().optional(),
    }),
    z.strictObject({
        type: z.literal('number'),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        unit: z.string().optional(),
    }),
    z.strictObject({
        type: z.literal('duration'),
        units: z.array(z.enum(['m', 'h', 'd'])).optional(),
        min: z.number().optional(),
        max: z.number().optional(),
    }),
    z.strictObject({
        type: z.literal('text'),
        format: settingTextFormatSchema.optional(),
        placeholder: z.string().optional(),
        maxLength: z.number().int().positive().optional(),
    }),
    z.strictObject({
        type: z.literal('textarea'),
        placeholder: z.string().optional(),
        maxLength: z.number().int().positive().optional(),
        rows: z.number().int().positive().optional(),
    }),
    z.strictObject({
        type: z.literal('secret'),
        placeholder: z.string().optional(),
        maxLength: z.number().int().positive().optional(),
    }),
    z.strictObject({
        type: z.literal('map'),
        keyFormat: z
            .union([
                settingTextFormatSchema,
                z.enum(['env-var']),
                z.string().min(1),
            ])
            .optional(),
        valueKind: z.enum(['text', 'secret-ref']).optional(),
        max: z.number().optional(),
    }),
])

const simpleControlTypeSchema = z.enum([
    'toggle',
    'number',
    'select',
    'text',
    'textarea',
    'secret',
])

export const settingCheckSchema = z.strictObject({
    code: z.string().min(1).max(64),
    message: z.string().max(400),
    when: settingConditionSchema,
    path: z.string().optional(),
})

const settingFieldCommon = {
    key: z.string().min(1).max(128),
    section: z.string().min(1).optional(),
    label: z.string().min(1).max(120),
    hint: z.string().max(400).optional(),
    default: jsonValueSchema.optional(),
    order: z.number().optional(),
    variants: z.array(z.string()).optional(),
    required: z.boolean().optional(),
}

/**
 * Extension settings are the doc 20 `SettingSpec` subset: no `binding`, `defaultFrom`,
 * `appliesTo`, `appliesWhen`, `requires`, `supports`, `mode` or `secret` (secret is derived from
 * `access.secrets`). Both the full `{ control: { type: ... } }` shape from the worked examples
 * and the compact `{ type: ... }` shape are accepted.
 */
export const settingSpecSubsetSchema = z.union([
    z.strictObject({
        ...settingFieldCommon,
        control: z.union([
            settingControlSchema,
            simpleControlTypeSchema.transform((type) => ({ type })),
        ]),
        checks: z.array(settingCheckSchema).optional(),
        options: z.array(schemaOptionSchema).optional(),
    }),
    z.strictObject({
        ...settingFieldCommon,
        type: simpleControlTypeSchema,
        placeholder: z.string().optional(),
        maxLength: z.number().int().positive().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        unit: z.string().optional(),
        options: z.array(schemaOptionSchema).optional(),
    }),
])

export const extensionOptionSourceSchema = z.strictObject({
    id: z.string().min(1).max(64),
    kind: z.enum([
        'provider',
        'environment-kinds',
        'environments',
        'regions',
        'owners',
        'roles',
        'static',
    ]),
    label: z.string().min(1).max(80),
    options: z.array(schemaOptionSchema).optional(),
})

export const panelViewSchema = z.strictObject({
    blocks: z
        .array(
            z.discriminatedUnion('type', [
                z.strictObject({
                    type: z.literal('table'),
                    procedure: z.string().min(1),
                    columns: z
                        .array(
                            z.strictObject({
                                key: z.string().min(1),
                                label: z.string().min(1),
                                format: z
                                    .enum([
                                        'text',
                                        'instant',
                                        'duration',
                                        'bytes',
                                        'status',
                                    ])
                                    .optional(),
                            })
                        )
                        .min(1),
                }),
                z.strictObject({
                    type: z.literal('stats'),
                    procedure: z.string().min(1),
                    keys: z.array(z.string().min(1)).min(1).max(6),
                }),
                z.strictObject({
                    type: z.literal('markdown'),
                    source: z.string().max(20_000),
                }),
            ])
        )
        .min(1)
        .max(8),
})

const contributionId = contributionBase.id
const contributionLabel = contributionBase.label
const contributionDescription = contributionBase.description

const extensionManifestV1 = z
    .strictObject({
        manifestVersion: z.literal(1),
        id: extensionIdSchema,
        name: z.string().min(1).max(80),
        version: extensionVersionSchema,
        publisher: z.strictObject({
            id: z.string().min(1).max(64),
            displayName: z.string().min(1).max(120),
            homepage: z.url().optional(),
        }),
        description: z.string().min(1).max(400),
        license: z.string().min(1).max(64),
        engines: z.strictObject({
            platform: z.string().min(1),
            protocol: z.number().int().positive(),
        }),

        kinds: z.array(extensionKindSchema).min(1),
        runs: z.discriminatedUnion('class', [
            z.strictObject({
                class: z.literal('in-process'),
                entry: z
                    .string()
                    .min(1)
                    .regex(/^(@[a-z0-9-]+\/)?[a-z0-9-]+$/),
            }),
            z.strictObject({
                class: z.literal('webhook'),
                endpoint: z.url().startsWith('https://'),
                signingKeyId: z.string().min(1).max(64).optional(),
            }),
            z.strictObject({
                class: z.literal('worker'),
                image: z.string().regex(/^[a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/),
                command: z.array(z.string()).max(16).optional(),
                healthcheck: z.strictObject({
                    kind: z.enum(['http', 'tcp']),
                    port: z.number().int().min(1).max(65535),
                    path: z.string().startsWith('/').optional(),
                    intervalSeconds: z
                        .number()
                        .int()
                        .min(5)
                        .max(300)
                        .default(15),
                    timeoutSeconds: z.number().int().min(1).max(60).default(5),
                }),
                resources: z.strictObject({
                    cpuShares: z.number().int().min(64).max(8192).default(256),
                    memoryLimitBytes: z
                        .number()
                        .int()
                        .min(32 * 1024 * 1024)
                        .default(128 * 1024 * 1024),
                }),
                placement: z
                    .enum(['mesh-wide', 'node-local'])
                    .default('mesh-wide'),
            }),
            z.strictObject({ class: z.literal('declarative') }),
        ]),

        access: z.strictObject({
            permissions: z.array(z.string().min(1)).default([]),
            scopes: z.array(accessScopeSchema).default([]),
            egress: z
                .array(z.string().regex(/^[a-z0-9*.-]+(:\d{1,5})?$/))
                .default([]),
            secrets: z.array(z.string().min(1)).default([]),
        }),

        config: z.strictObject({
            version: z.number().int().positive(),
            fields: z.array(settingSpecSubsetSchema).default([]),
            optionSources: z.array(extensionOptionSourceSchema).default([]),
        }),

        contributions: z.strictObject({
            builders: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        producesDockerfile: z.boolean().default(false),
                    })
                )
                .default([]),
            runners: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        shape: z
                            .enum(['container', 'stack'])
                            .default('container'),
                    })
                )
                .default([]),
            triggerSources: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        accepts: z
                            .array(
                                z.string().regex(/^[a-z0-9-]+\/[a-z0-9-*]+$/)
                            )
                            .min(1),
                    })
                )
                .default([]),
            deployHooks: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        stage: z.enum([
                            'before_build',
                            'after_build',
                            'before_release',
                            'after_release',
                            'on_failure',
                        ]),
                        mode: z
                            .enum(['blocking', 'observe'])
                            .default('observe'),
                        order: z.number().int().min(-1000).max(1000).default(0),
                        timeoutSeconds: z
                            .number()
                            .int()
                            .min(1)
                            .max(300)
                            .default(30),
                    })
                )
                .default([]),
            notificationChannels: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        fields: z.array(settingSpecSubsetSchema).default([]),
                        scopes: z
                            .array(z.enum(['platform', 'project']))
                            .default(['platform', 'project']),
                    })
                )
                .default([]),
            middlewareKinds: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        version: z.number().int().positive(),
                        traefikKey: z.string().min(1).max(64),
                        phase: z.number().int().min(0).max(5),
                        fields: z.array(settingSpecSubsetSchema).default([]),
                    })
                )
                .default([]),
            settingsFieldKinds: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        container: z.literal('rows'),
                        fields: z.array(settingSpecSubsetSchema).min(1).max(24),
                        min: z.number().int().nonnegative().optional(),
                        max: z.number().int().positive().optional(),
                        uniqueBy: z.array(z.string().min(1)).max(4).default([]),
                    })
                )
                .default([]),
            settingsOptionSources: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        source: z.string().min(1).max(64),
                    })
                )
                .default([]),
            providers: z
                .array(
                    z.strictObject({
                        id: contributionId,
                        label: contributionLabel,
                        description: contributionDescription,
                        providerKind: z.enum([
                            'code',
                            'dns',
                            'registry',
                            'edge',
                            'secrets',
                        ]),
                    })
                )
                .default([]),
            panels: z
                .array(
                    z.strictObject({
                        id: z
                            .string()
                            .min(1)
                            .max(64)
                            .regex(/^[a-z0-9][a-z0-9-]*$/),
                        label: z.string().min(1).max(60),
                        icon: z.string().min(1).max(40),
                        route: z.string().startsWith('/'),
                        capability: z.string().optional(),
                        view: panelViewSchema,
                    })
                )
                .default([]),
            cliCommands: z
                .array(
                    z.strictObject({
                        name: z.string().regex(/^[a-z][a-z0-9-]*$/),
                        summary: z.string().min(1).max(120),
                        args: z
                            .array(
                                z.strictObject({
                                    name: z.string().regex(/^[a-z][a-z0-9-]*$/),
                                    required: z.boolean().default(false),
                                    variadic: z.boolean().default(false),
                                })
                            )
                            .default([]),
                        procedure: z.string().min(1),
                    })
                )
                .default([]),
        }),

        marketing: z
            .strictObject({
                summary: z.string().max(200),
                readme: z.string().max(20_000).optional(),
                screenshots: z.array(z.url()).max(6).default([]),
                categories: z.array(z.string()).max(6).default([]),
            })
            .optional(),
    })
    .superRefine((manifest, ctx) => {
        const duplicate = (
            path: (string | number)[],
            ids: readonly string[],
            label: string
        ): void => {
            const seen = new Set<string>()
            for (const [index, id] of ids.entries()) {
                if (seen.has(id)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [...path, index],
                        message: `duplicate ${label} id '${id}'`,
                    })
                }
                seen.add(id)
            }
        }

        duplicate(['kinds'], manifest.kinds, 'kind')
        duplicate(
            ['config', 'fields'],
            manifest.config.fields.map((field) => field.key),
            'config field'
        )
        duplicate(
            ['config', 'optionSources'],
            manifest.config.optionSources.map((source) => source.id),
            'option source'
        )

        const contributionLists: readonly [string, readonly string[]][] = [
            [
                'builders',
                manifest.contributions.builders.map((item) => item.id),
            ],
            ['runners', manifest.contributions.runners.map((item) => item.id)],
            [
                'triggerSources',
                manifest.contributions.triggerSources.map((item) => item.id),
            ],
            [
                'deployHooks',
                manifest.contributions.deployHooks.map((item) => item.id),
            ],
            [
                'notificationChannels',
                manifest.contributions.notificationChannels.map(
                    (item) => item.id
                ),
            ],
            [
                'middlewareKinds',
                manifest.contributions.middlewareKinds.map((item) => item.id),
            ],
            [
                'settingsFieldKinds',
                manifest.contributions.settingsFieldKinds.map(
                    (item) => item.id
                ),
            ],
            [
                'settingsOptionSources',
                manifest.contributions.settingsOptionSources.map(
                    (item) => item.id
                ),
            ],
            [
                'providers',
                manifest.contributions.providers.map((item) => item.id),
            ],
            ['panels', manifest.contributions.panels.map((item) => item.id)],
            [
                'cliCommands',
                manifest.contributions.cliCommands.map((item) => item.name),
            ],
        ]
        for (const [key, ids] of contributionLists) {
            duplicate(['contributions', key], ids, key)
        }

        if (
            manifest.runs.class === 'worker' &&
            manifest.contributions.middlewareKinds.length > 0
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['contributions', 'middlewareKinds'],
                message: 'worker extensions cannot contribute middleware kinds',
            })
        }
        if (
            manifest.runs.class === 'worker' &&
            manifest.contributions.settingsFieldKinds.length > 0
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['contributions', 'settingsFieldKinds'],
                message:
                    'worker extensions cannot contribute settings field kinds',
            })
        }
        if (
            manifest.runs.class !== 'in-process' &&
            manifest.contributions.middlewareKinds.length > 0
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['contributions', 'middlewareKinds'],
                message:
                    'only in-process extensions can contribute middleware kinds',
            })
        }
    })

export const extensionManifestSchema = extensionManifestV1
export type ExtensionManifest = z.output<typeof extensionManifestSchema>
export type ExtensionManifestInput = z.input<typeof extensionManifestSchema>
export type PanelView = z.output<typeof panelViewSchema>
export type SettingSpecSubset = z.output<typeof settingSpecSubsetSchema>
export type SettingControl = z.output<typeof settingControlSchema>

/** Parse and validate a manifest; throws a ZodError when invalid. */
export function parseExtensionManifest(value: unknown): ExtensionManifest {
    return extensionManifestSchema.parse(value)
}

export type { ContributionKind }
