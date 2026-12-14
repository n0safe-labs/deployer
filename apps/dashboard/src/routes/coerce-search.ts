import type { z } from 'zod'

/**
 * Local mirror of `coerceSearchParams` from
 * `@deployer/declarative-routing/page-wrappers/coerce-search`.
 *
 * Why local: that helper is reachable only via the package's `./*` wildcard
 * export, and its resolution under the dashboard's Next build conventions
 * could not be verified here, so importing it would be fragile. This mirror
 * keeps the same contract and is unit-tested in `coerce-search.spec.ts`.
 * One deliberate tightening: boolean array items follow the scalar boolean
 * rules (`'true'`/`'1'`/`'false'`/`'0'`), leaving anything else untouched so
 * Zod throws instead of silently coercing to `false`.
 *
 * Next.js hands `searchParams` as raw strings (or arrays of them). A route
 * schema is written for the parsed value (`page: z.number()`,
 * `flag: z.boolean()`), so coercion walks the object schema and converts
 * only keys whose base type is `number`, `boolean` or `array`; string,
 * enum and union keys are left untouched, so `?q=123` stays `"123"` and a
 * bogus enum still fails. Unknown keys are preserved (loose objects).
 * Unparseable numbers/booleans are left as strings so Zod throws.
 */
export function coerceSearchParams(schema: z.ZodType, raw: unknown): unknown {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return raw
    }

    const shape = objectShape(schema)
    if (shape === null) return raw

    const out: Record<string, unknown> = {
        ...(raw as Record<string, unknown>),
    }
    for (const [key, field] of Object.entries(shape)) {
        const value = out[key]
        if (value === undefined) continue
        out[key] = coerceValue(field, value)
    }
    return out
}

interface ZodDef {
    type?: string
    innerType?: z.ZodType
    element?: z.ZodType
    shape?: unknown
}

function defOf(schema: z.ZodType): ZodDef | undefined {
    return (schema as unknown as { _zod?: { def?: ZodDef } })._zod?.def
}

/** Unwraps optional/default/nullable (any `innerType` wrapper) layers. */
function unwrap(schema: z.ZodType): z.ZodType {
    let current = schema
    for (let step = 0; step < 12; step += 1) {
        const inner = defOf(current)?.innerType
        if (inner === undefined) return current
        current = inner
    }
    return current
}

function objectShape(schema: z.ZodType): Record<string, z.ZodType> | null {
    const base = unwrap(schema)
    if (defOf(base)?.type !== 'object') return null
    // Zod 4 exposes the shape through `_zod.def.shape` (object or getter).
    const shape = defOf(base)?.shape
    if (typeof shape === 'function') {
        return (shape as () => Record<string, z.ZodType>)()
    }
    if (shape !== null && typeof shape === 'object') {
        return shape as Record<string, z.ZodType>
    }
    const direct = (base as unknown as { shape?: unknown }).shape
    if (direct !== null && typeof direct === 'object') {
        return direct as Record<string, z.ZodType>
    }
    return null
}

function coerceValue(field: z.ZodType, value: unknown): unknown {
    const base = unwrap(field)
    const type = defOf(base)?.type
    if (type === 'number') return coerceNumber(value)
    if (type === 'boolean') return coerceBoolean(value)
    if (type === 'array') {
        const itemSchema = defOf(base)?.element ?? defOf(base)?.innerType
        const items = Array.isArray(value) ? value : [value]
        if (itemSchema === undefined) return items
        return items.map((item) => coerceValue(itemSchema, item))
    }
    // string, enum, union and everything else: untouched.
    return value
}

function coerceNumber(value: unknown): unknown {
    if (typeof value !== 'string') return value
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : value
}

function coerceBoolean(value: unknown): unknown {
    if (value === 'true' || value === '1') return true
    if (value === 'false' || value === '0') return false
    return value
}
