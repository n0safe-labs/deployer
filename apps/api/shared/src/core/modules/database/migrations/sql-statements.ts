/**
 * Split a migration SQL script into individual statements for drivers that only accept
 * one command per prepared statement (Effect PgClient uses the extended query protocol).
 *
 * Honours single-quoted strings, double-quoted identifiers, dollar-quoted bodies (`DO $$ … $$`),
 * line comments and (nested) block comments, so a semicolon inside any of those does not split.
 */
export function splitSqlStatements(input: string): string[] {
    const statements: string[] = []
    let current = ''
    let index = 0
    let dollarTag: string | null = null
    let inLineComment = false
    let blockCommentDepth = 0
    let inSingleQuote = false
    let inDoubleQuote = false
    let hasCode = false

    const pushStatement = (): void => {
        if (hasCode) statements.push(current.trim())
        current = ''
        hasCode = false
    }

    while (index < input.length) {
        const char = input[index]!
        const next = input[index + 1]

        if (inLineComment) {
            current += char
            if (char === '\n') inLineComment = false
            index += 1
            continue
        }

        if (blockCommentDepth > 0) {
            if (char === '/' && next === '*') {
                current += '/*'
                blockCommentDepth += 1
                index += 2
                continue
            }
            if (char === '*' && next === '/') {
                current += '*/'
                blockCommentDepth -= 1
                index += 2
                continue
            }
            current += char
            index += 1
            continue
        }

        if (dollarTag !== null) {
            if (input.startsWith(dollarTag, index)) {
                current += dollarTag
                index += dollarTag.length
                dollarTag = null
                continue
            }
            current += char
            index += 1
            continue
        }

        if (inSingleQuote) {
            current += char
            if (char === "'" && next === "'") {
                current += next
                index += 2
                continue
            }
            if (char === "'") inSingleQuote = false
            index += 1
            continue
        }

        if (inDoubleQuote) {
            current += char
            if (char === '"' && next === '"') {
                current += next
                index += 2
                continue
            }
            if (char === '"') inDoubleQuote = false
            index += 1
            continue
        }

        if (char === '-' && next === '-') {
            current += '--'
            inLineComment = true
            index += 2
            continue
        }
        if (char === '/' && next === '*') {
            current += '/*'
            blockCommentDepth = 1
            index += 2
            continue
        }
        if (char === "'") {
            hasCode = true
            current += char
            inSingleQuote = true
            index += 1
            continue
        }
        if (char === '"') {
            hasCode = true
            current += char
            inDoubleQuote = true
            index += 1
            continue
        }
        if (char === '$') {
            const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(
                input.slice(index)
            )
            if (match !== null) {
                hasCode = true
                dollarTag = match[0]
                current += dollarTag
                index += dollarTag.length
                continue
            }
        }
        if (char === ';') {
            current += ';'
            pushStatement()
            index += 1
            continue
        }

        if (!/\s/.test(char)) hasCode = true
        current += char
        index += 1
    }

    pushStatement()
    return statements
}
