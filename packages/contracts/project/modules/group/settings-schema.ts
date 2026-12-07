import z from 'zod/v4'

/**
 * The wire shape of the settings schema the dashboard builds its forms from.
 *
 * It mirrors `SettingsSchema` in `apps/dashboard/src/domains/tree/schema/types.ts`. It is plain data:
 * the project service serves it (`GET /groups/schema`), so a new setting, provider kind or rule
 * needs no dashboard release.
 */

export const groupEnvKindSchema = z.enum([
    'production',
    'staging',
    'development',
    'custom',
])

export const settingProviderKindSchema = z.enum([
    'dns',
    'registry',
    'git',
    'secrets',
    'notification',
    'certificate',
])
export type SettingProviderKind = z.output<typeof settingProviderKindSchema>

export const settingSectionIdSchema = z.enum([
    'environments',
    'domains',
    'providers',
    'source',
    'runner',
    'network',
    'routing',
    'variables',
    'placement',
    'releases',
    'previews',
    'access',
    'operations',
    'ownership',
    'statusPage',
])
export type SettingSectionId = z.output<typeof settingSectionIdSchema>

export const settingKeyModeSchema = z.enum(['override', 'merge', 'default'])
export type SettingKeyMode = z.output<typeof settingKeyModeSchema>

export const settingTextFormatSchema = z.enum([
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

export const schemaOptionSchema = z.object({
    value: z.string(),
    label: z.string(),
    hint: z.string().optional(),
})
export type SchemaOptionView = z.output<typeof schemaOptionSchema>

export const optionSourceSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('static'),
        options: z.array(schemaOptionSchema),
    }),
    z.object({
        kind: z.literal('provider'),
        provider: settingProviderKindSchema,
    }),
    z.object({ kind: z.literal('environment-kinds') }),
    z.object({ kind: z.literal('environments') }),
    z.object({ kind: z.literal('preview-baselines') }),
    z.object({ kind: z.literal('regions') }),
    z.object({ kind: z.literal('owners') }),
    z.object({ kind: z.literal('roles') }),
])
export type OptionSourceView = z.output<typeof optionSourceSchema>

export const settingControlSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('toggle'),
        onLabel: z.string().optional(),
        offLabel: z.string().optional(),
    }),
    z.object({ type: z.literal('select'), source: optionSourceSchema }),
    z.object({
        type: z.literal('multiselect'),
        source: optionSourceSchema,
        max: z.number().optional(),
    }),
    z.object({
        type: z.literal('number'),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        unit: z.string().optional(),
    }),
    z.object({
        type: z.literal('duration'),
        units: z.array(z.enum(['m', 'h', 'd'])),
        min: z.number().optional(),
        max: z.number().optional(),
    }),
    z.object({
        type: z.literal('text'),
        format: settingTextFormatSchema,
        placeholder: z.string().optional(),
        maxLength: z.number().optional(),
    }),
    z.object({
        type: z.literal('map'),
        keyFormat: z.union([settingTextFormatSchema, z.literal('env-var')]),
        valueKind: z.enum(['text', 'secret-ref']),
        max: z.number().optional(),
    }),
])
export type SettingControlView = z.output<typeof settingControlSchema>

const conditionValueSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.string()),
    z.record(z.string(), z.string()),
])

/** A condition, as the dashboard evaluates it. `all`, `any` and `not` nest, so the type is written out. */
export type SettingConditionView =
    | { all: SettingConditionView[] }
    | { any: SettingConditionView[] }
    | { not: SettingConditionView }
    | {
          op: 'set' | 'unset'
          scope: 'self' | 'ancestors' | 'descendants'
          key: string
      }
    | {
          op: 'eq' | 'ne'
          scope: 'self' | 'ancestors' | 'descendants'
          key: string
          value: string | number | boolean | string[] | Record<string, string>
      }
    | {
          op: 'in'
          scope: 'self' | 'ancestors' | 'descendants'
          key: string
          values: string[]
      }
    | {
          op: 'has-environment'
          kind?: 'production' | 'staging' | 'development' | 'custom'
      }
    | { op: 'is-group'; value: boolean }
    | { op: 'has-provider'; provider: SettingProviderKind }

const conditionScopeSchema = z.enum(['self', 'ancestors', 'descendants'])

export const settingConditionSchema: z.ZodType<SettingConditionView> = z.lazy(
    () =>
        z.union([
            z.object({ all: z.array(settingConditionSchema) }),
            z.object({ any: z.array(settingConditionSchema) }),
            z.object({ not: settingConditionSchema }),
            z.object({
                op: z.enum(['set', 'unset']),
                scope: conditionScopeSchema,
                key: z.string(),
            }),
            z.object({
                op: z.enum(['eq', 'ne']),
                scope: conditionScopeSchema,
                key: z.string(),
                value: conditionValueSchema,
            }),
            z.object({
                op: z.literal('in'),
                scope: conditionScopeSchema,
                key: z.string(),
                values: z.array(z.string()),
            }),
            z.object({
                op: z.literal('has-environment'),
                kind: groupEnvKindSchema.optional(),
            }),
            z.object({ op: z.literal('is-group'), value: z.boolean() }),
            z.object({
                op: z.literal('has-provider'),
                provider: settingProviderKindSchema,
            }),
        ])
)

export const settingOptionRuleSchema = z.object({
    value: z.string(),
    availableWhen: settingConditionSchema,
    reason: z.string(),
})
export type SettingOptionRuleView = z.output<typeof settingOptionRuleSchema>

export const settingSpecSchema = z.object({
    key: z.string(),
    section: settingSectionIdSchema,
    label: z.string(),
    hint: z.string(),
    mode: settingKeyModeSchema,
    control: settingControlSchema,
    default: conditionValueSchema.optional(),
    requires: settingConditionSchema.optional(),
    requiresReason: z.string().optional(),
    hideWhen: settingConditionSchema.optional(),
    optionRules: z.array(settingOptionRuleSchema).optional(),
    appliesTo: z.array(z.enum(['group', 'service'])).optional(),
    sensitive: z.boolean().optional(),
    /** Whether a group may narrow the choices below it. Absent: true for select, multiselect, number and duration. */
    narrowable: z.boolean().optional(),
})
export type SettingSpecView = z.output<typeof settingSpecSchema>

/** A page of the settings screen: a task-shaped set of settings, decided by the platform with the settings. */
export const settingsPageSchema = z.object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    /** Setting keys, in the order they are shown. */
    keys: z.array(z.string()),
    appliesTo: z.array(z.enum(['group', 'service'])).optional(),
})
export type SettingsPageView = z.output<typeof settingsPageSchema>

export const settingsSchemaSchema = z.object({
    version: z.number().int().positive(),
    specs: z.array(settingSpecSchema),
    pages: z.array(settingsPageSchema).optional(),
})
export type SettingsSchemaView = z.output<typeof settingsSchemaSchema>
