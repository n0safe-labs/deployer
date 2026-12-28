/** Dates arrive as `Date` over the RPC mesh and as ISO strings over OpenAPI. */
export const asDate = (value: Date | string): Date =>
    value instanceof Date ? value : new Date(value)

export const asNullableDate = (
    value: Date | string | null | undefined
): Date | null =>
    value === null || value === undefined ? null : asDate(value)
