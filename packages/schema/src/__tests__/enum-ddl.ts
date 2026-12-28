export type EnumDefinitions = Map<string, string[]>

/** Replay enum DDL from migration SQL into a name → labels map, in document order. */
export function applyEnumDdl(
    sql: string,
    enums: EnumDefinitions = new Map()
): EnumDefinitions {
    const stripped = sql
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/--[^\n]*/g, '')
    const name = '(?:(?:"public"|public)\\s*\\.\\s*)?(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))'
    const parseName = (match: RegExpMatchArray): string =>
        match[1] ?? match[2]!
    const events: Array<{ index: number; run: () => void }> = []

    for (const match of stripped.matchAll(
        new RegExp(
            `CREATE\\s+TYPE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${name}\\s+AS\\s+ENUM\\s*\\(([\\s\\S]*?)\\)\\s*;`,
            'gi'
        )
    )) {
        const typeName = parseName(match)
        const labels = [...match[3]!.matchAll(/'((?:[^']|'')*)'/g)].map(
            (label) => label[1]!.replaceAll("''", "'")
        )
        events.push({
            index: match.index!,
            run: () => {
                if (!enums.has(typeName)) enums.set(typeName, labels)
            },
        })
    }
    for (const match of stripped.matchAll(
        new RegExp(
            `ALTER\\s+TYPE\\s+${name}\\s+ADD\\s+VALUE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?'((?:[^']|'')*)'(?:\\s+(BEFORE|AFTER)\\s+'((?:[^']|'')*)')?\\s*;`,
            'gi'
        )
    )) {
        const typeName = parseName(match)
        const onlyIfMissing = match[3] !== undefined
        const label = match[4]!.replaceAll("''", "'")
        const direction = match[5]?.toUpperCase()
        const anchor = match[6]?.replaceAll("''", "'")
        events.push({
            index: match.index!,
            run: () => {
                const labels = enums.get(typeName)
                if (labels === undefined) {
                    throw new Error(`ALTER TYPE ${typeName}: enum is not defined`)
                }
                if (onlyIfMissing && labels.includes(label)) return
                if (direction === undefined) {
                    labels.push(label)
                    return
                }
                const at = labels.indexOf(anchor!)
                if (at === -1) {
                    throw new Error(
                        `ALTER TYPE ${typeName}: anchor ${anchor} not found`
                    )
                }
                labels.splice(direction === 'BEFORE' ? at : at + 1, 0, label)
            },
        })
    }
    for (const match of stripped.matchAll(
        new RegExp(
            `DROP\\s+TYPE\\s+(?:IF\\s+EXISTS\\s+)?${name}\\s*;`,
            'gi'
        )
    )) {
        const typeName = parseName(match)
        events.push({
            index: match.index!,
            run: () => {
                enums.delete(typeName)
            },
        })
    }

    events.sort((a, b) => a.index - b.index)
    for (const event of events) event.run()
    return enums
}
