import z from 'zod/v4'

import type { Json } from './ids'

/**
 * The closed predicate DSL (`20-service-settings-model.md` §20.3.3).
 *
 * JSON-serialisable, no user expressions, one evaluator. Adding an op is a code change with a
 * test on both sides; there is deliberately no `eval`, no template string and no regex beyond
 * `matches`.
 */

export type ConditionScope = 'self' | 'ancestors' | 'descendants'

export type Comparison = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte'

export type Condition =
    | { readonly all: readonly Condition[] }
    | { readonly any: readonly Condition[] }
    | { readonly not: Condition }
    | {
          readonly op: 'eq' | 'ne'
          readonly key: string
          readonly scope?: ConditionScope
          readonly value: Json
      }
    | {
          readonly op: 'in'
          readonly key: string
          readonly scope?: ConditionScope
          readonly values: readonly Json[]
      }
    | {
          readonly op: 'set' | 'unset' | 'truthy' | 'falsy'
          readonly key: string
          readonly scope?: ConditionScope
      }
    | {
          readonly op: 'lt' | 'lte' | 'gt' | 'gte'
          readonly key: string
          readonly scope?: ConditionScope
          readonly value: number
      }
    | {
          readonly op: 'matches'
          readonly key: string
          readonly scope?: ConditionScope
          readonly pattern: string
      }
    | {
          readonly op: 'count'
          readonly key: string
          readonly scope?: ConditionScope
          readonly cmp: Comparison
          readonly value: number
      }
    | {
          readonly op: 'same'
          readonly keys: readonly [string, string]
          readonly scope?: ConditionScope
      }
    /** Two resolved values compared as numbers: `timeout < interval`, `min <= max`. */
    | {
          readonly op: 'compare'
          readonly keys: readonly [string, string]
          readonly cmp: Comparison
          readonly scope?: ConditionScope
      }
    /** Validation only: `key` must be set when `when` holds. Visibility always evaluates true. */
    | {
          readonly op: 'requires-key'
          readonly key: string
          readonly scope?: ConditionScope
          readonly when: Condition
      }
    | {
          readonly op:
              | 'env-kind'
              | 'runner'
              | 'builder'
              | 'stack'
              | 'primitive'
              | 'provider'
          readonly values: readonly string[]
      }
    | { readonly op: 'has-provider'; readonly provider: string }
    | { readonly op: 'is-group' | 'is-service'; readonly value: boolean }

export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
    z.union([
        z.null(),
        z.boolean(),
        z.number(),
        z.string(),
        z.array(jsonSchema),
        z.record(z.string(), jsonSchema),
    ])
)

const keyRef = {
    key: z.string().min(1),
    scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
} as const

const comparisonSchema = z.enum(['eq', 'ne', 'lt', 'lte', 'gt', 'gte'])

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
    z.union([
        z.object({ all: z.array(conditionSchema) }),
        z.object({ any: z.array(conditionSchema) }),
        z.object({ not: conditionSchema }),
        z.object({ op: z.enum(['eq', 'ne']), ...keyRef, value: jsonSchema }),
        z.object({
            op: z.literal('in'),
            ...keyRef,
            values: z.array(jsonSchema),
        }),
        z.object({
            op: z.enum(['set', 'unset', 'truthy', 'falsy']),
            ...keyRef,
        }),
        z.object({
            op: z.enum(['lt', 'lte', 'gt', 'gte']),
            ...keyRef,
            value: z.number(),
        }),
        z.object({
            op: z.literal('matches'),
            ...keyRef,
            pattern: z.string().min(1),
        }),
        z.object({
            op: z.literal('count'),
            ...keyRef,
            cmp: comparisonSchema,
            value: z.number().int().nonnegative(),
        }),
        z.object({
            op: z.literal('same'),
            keys: z.tuple([z.string().min(1), z.string().min(1)]),
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
        }),
        z.object({
            op: z.literal('compare'),
            keys: z.tuple([z.string().min(1), z.string().min(1)]),
            cmp: comparisonSchema,
            scope: z.enum(['self', 'ancestors', 'descendants']).optional(),
        }),
        z.object({
            op: z.literal('requires-key'),
            ...keyRef,
            when: conditionSchema,
        }),
        z.object({
            op: z.enum([
                'env-kind',
                'runner',
                'builder',
                'stack',
                'primitive',
                'provider',
            ]),
            values: z.array(z.string().min(1)),
        }),
        z.object({
            op: z.literal('has-provider'),
            provider: z.string().min(1),
        }),
        z.object({
            op: z.enum(['is-group', 'is-service']),
            value: z.boolean(),
        }),
    ])
)

/** Every key a condition reads, for the registry's declared-key and cycle checks. */
export function conditionKeys(condition: Condition): readonly string[] {
    if ('all' in condition) return condition.all.flatMap(conditionKeys)
    if ('any' in condition) return condition.any.flatMap(conditionKeys)
    if ('not' in condition) return conditionKeys(condition.not)
    if (condition.op === 'same' || condition.op === 'compare')
        return condition.keys
    if (condition.op === 'requires-key')
        return [condition.key, ...conditionKeys(condition.when)]
    if (
        condition.op === 'env-kind' ||
        condition.op === 'runner' ||
        condition.op === 'builder' ||
        condition.op === 'stack' ||
        condition.op === 'primitive' ||
        condition.op === 'provider' ||
        condition.op === 'has-provider' ||
        condition.op === 'is-group' ||
        condition.op === 'is-service'
    )
        return []
    return 'key' in condition ? [condition.key] : []
}
