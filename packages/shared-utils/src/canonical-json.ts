/**
 * Canonical JSON: the one byte form a value takes when it is signed or hashed.
 *
 * Keys are sorted by UTF-16 code unit (the default `Array.prototype.sort()`
 * string order), separators are compact, and arrays keep their order.
 * `undefined` object properties are dropped, `undefined` and holes in arrays
 * encode as `null`, and `-0` normalizes to `0`. Numbers are formatted with
 * `JSON.stringify`, never re-rounded.
 *
 * Anything that cannot be encoded deterministically throws a `TypeError`
 * instead of inventing a value: a top-level `undefined`, functions, symbols,
 * bigints, non-finite numbers, circular structures, and non-plain objects
 * (`Date`, `Map`, `Set`, class instances — `toJSON` is never honoured).
 * Null-prototype objects are plain. A shared (DAG) reference that is not an
 * ancestor encodes twice; only a true cycle throws.
 */
export function canonicalJson(value: unknown): string {
    const ancestors = new Set<object>()
    const encode = (input: unknown): string => {
        if (input === null) return 'null'
        switch (typeof input) {
            case 'boolean':
                return input ? 'true' : 'false'
            case 'number': {
                if (!Number.isFinite(input))
                    throw new TypeError(
                        'canonicalJson: non-finite number cannot be canonicalized'
                    )
                if (Object.is(input, -0)) return '0'
                return JSON.stringify(input)
            }
            case 'string':
                return JSON.stringify(input)
            case 'object': {
                if (ancestors.has(input))
                    throw new TypeError(
                        'canonicalJson: cyclic value (circular reference) cannot be canonicalized'
                    )
                ancestors.add(input)
                try {
                    if (Array.isArray(input)) {
                        const parts: string[] = []
                        // `for...of` yields `undefined` for holes, which
                        // encode as `null` below — same as an explicit
                        // `undefined` element.
                        for (const item of input as unknown[]) {
                            parts.push(
                                item === undefined ? 'null' : encode(item)
                            )
                        }
                        return `[${parts.join(',')}]`
                    }
                    const prototype = Object.getPrototypeOf(input) as unknown
                    if (prototype !== null && prototype !== Object.prototype)
                        throw new TypeError(
                            'canonicalJson: cannot canonicalize a non-plain object (Date, Map, class instance)'
                        )
                    const record = input as Record<string, unknown>
                    const entries = Object.keys(record)
                        .filter((key) => record[key] !== undefined)
                        .sort()
                        .map(
                            (key) =>
                                `${JSON.stringify(key)}:${encode(record[key])}`
                        )
                    return `{${entries.join(',')}}`
                } finally {
                    ancestors.delete(input)
                }
            }
            default:
                throw new TypeError(
                    `canonicalJson: cannot canonicalize a value of type ${typeof input}`
                )
        }
    }
    return encode(value)
}
