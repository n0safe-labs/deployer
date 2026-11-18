import type { z } from 'zod'

/**
 * Next.js hands `searchParams` as raw strings (or arrays of them). A route
 * schema is written for the parsed value (`page: z.number()`, `flag: z.boolean()`),
 * so a hard load of `?page=2` would otherwise fail at the route boundary while
 * the client hook (nuqs) parses it fine.
 *
 * This walks the object schema and coerces only the keys whose base type is
 * `number`, `boolean` or `array`; string keys are left untouched, so
 * `?q=123` stays the string `"123"`.
 */
export function coerceSearchParams(
    schema: z.ZodType,
    raw: Record<string, string | string[] | undefined>
): Record<string, unknown> {
    const shape = objectShape(schema)
    if (shape === null) return { ...raw }

    const out: Record<string, unknown> = { ...raw }
    for (const [key, field] of Object.entries(shape)) {
        const value = out[key] as string | string[] | undefined
        if (value === undefined) continue
        switch (baseType(field)) {
            case 'number':
                out[key] = coerceNumber(value)
                break
            case 'boolean':
                out[key] = coerceBoolean(value)
                break
            case 'array':
                out[key] = coerceArray(value, arrayItemType(field), baseType)
                break
            default:
                break
        }
    }
    return out
}

function objectShape(schema: z.ZodType): Record<string, z.ZodType> | null {
    const type = baseType(schema)
    if (type !== 'object') return null
    // Zod 4 exposes the shape through `_zod.def.shape` (object or getter).
    const def = (schema as unknown as { _zod?: { def?: { shape?: unknown } } })
        ._zod?.def
    const shape = def?.shape
    if (typeof shape === 'function') {
        return (shape as () => Record<string, z.ZodType>)()
    }
    if (shape !== null && typeof shape === 'object') {
        return shape as Record<string, z.ZodType>
    }
    return null
}

function baseType(schema: z.ZodType): string {
    let current = schema
    for (let step = 0; step < 12; step += 1) {
        const def = (
            current as unknown as {
                _zod?: { def?: { type?: string; innerType?: z.ZodType } }
            }
        )._zod?.def
        if (def?.type === undefined) return 'unknown'
        if (def.innerType !== undefined) {
            current = def.innerType
            continue
        }
        return def.type
    }
    return 'unknown'
}

function arrayItemType(schema: z.ZodType): z.ZodType | undefined {
    const def = (
        schema as unknown as {
            _zod?: { def?: { element?: z.ZodType; innerType?: z.ZodType } }
        }
    )._zod?.def
    return def?.element ?? def?.innerType
}

function coerceNumber(
    value: string | string[]
): number | string | string[] {
    if (Array.isArray(value)) return value
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : value
}

function coerceBoolean(value: string | string[]): boolean | string | string[] {
    if (value === 'true' || value === '1') return true
    if (value === 'false' || value === '0') return false
    return value
}

function coerceArray(
    value: string | string[],
    itemSchema: z.ZodType | undefined,
    typeOf: (schema: z.ZodType) => string
): string | string[] | number[] | boolean[] {
    const items = Array.isArray(value) ? value : [value]
    const itemType = itemSchema === undefined ? 'string' : typeOf(itemSchema)
    if (itemType === 'number') {
        const numbers = items.map((item) => Number(item))
        return numbers.every((item) => Number.isFinite(item)) ? numbers : items
    }
    if (itemType === 'boolean') return items.map((item) => item === 'true')
    return items
}
