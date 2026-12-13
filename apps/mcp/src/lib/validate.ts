import type { JsonSchema } from '../tools/types'

/**
 * A deliberately small JSON Schema subset: exactly what the tool definitions in
 * this package use. Inputs are validated before a handler runs, so an upstream
 * request is never built from unvalidated data.
 */
export function validateArguments(
    schema: JsonSchema,
    value: unknown,
    path = 'arguments'
): readonly string[] {
    const errors: string[] = []

    if (schema.type === 'object') {
        if (!isPlainObject(value)) {
            return [`${path} must be an object.`]
        }
        const properties = schema.properties ?? {}
        for (const key of schema.required ?? []) {
            if (!(key in value)) errors.push(`${path}.${key} is required.`)
        }
        for (const [key, propertySchema] of Object.entries(properties)) {
            if (!(key in value)) continue
            errors.push(
                ...validateArguments(
                    propertySchema,
                    value[key],
                    `${path}.${key}`
                )
            )
        }
        if (schema.additionalProperties === false) {
            for (const key of Object.keys(value)) {
                if (!(key in properties)) {
                    errors.push(`${path}.${key} is not an accepted field.`)
                }
            }
        }
        return errors
    }

    if (value === undefined) return errors

    if (schema.enum !== undefined) {
        if (typeof value !== 'string' || !schema.enum.includes(value)) {
            return [`${path} must be one of: ${schema.enum.join(', ')}.`]
        }
    }

    switch (schema.type) {
        case 'string':
            if (typeof value !== 'string') {
                errors.push(`${path} must be a string.`)
                break
            }
            if (
                schema.minLength !== undefined &&
                value.length < schema.minLength
            ) {
                errors.push(
                    `${path} must be at least ${String(schema.minLength)} characters.`
                )
            }
            if (
                schema.maxLength !== undefined &&
                value.length > schema.maxLength
            ) {
                errors.push(
                    `${path} must be at most ${String(schema.maxLength)} characters.`
                )
            }
            break
        case 'integer':
            if (typeof value !== 'number' || !Number.isInteger(value)) {
                errors.push(`${path} must be an integer.`)
                break
            }
            if (schema.minimum !== undefined && value < schema.minimum) {
                errors.push(
                    `${path} must be at least ${String(schema.minimum)}.`
                )
            }
            if (schema.maximum !== undefined && value > schema.maximum) {
                errors.push(
                    `${path} must be at most ${String(schema.maximum)}.`
                )
            }
            break
        case 'number':
            if (typeof value !== 'number' || !Number.isFinite(value)) {
                errors.push(`${path} must be a number.`)
                break
            }
            if (schema.minimum !== undefined && value < schema.minimum) {
                errors.push(
                    `${path} must be at least ${String(schema.minimum)}.`
                )
            }
            if (schema.maximum !== undefined && value > schema.maximum) {
                errors.push(
                    `${path} must be at most ${String(schema.maximum)}.`
                )
            }
            break
        case 'boolean':
            if (typeof value !== 'boolean') {
                errors.push(`${path} must be a boolean.`)
            }
            break
        case 'array': {
            if (!Array.isArray(value)) {
                errors.push(`${path} must be an array.`)
                break
            }
            const items = schema.items
            if (items !== undefined) {
                value.forEach((item, index) => {
                    errors.push(
                        ...validateArguments(
                            items,
                            item,
                            `${path}[${String(index)}]`
                        )
                    )
                })
            }
            break
        }
        case undefined:
            break
        default:
            errors.push(`${path} has an unsupported schema.`)
    }
    return errors
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
