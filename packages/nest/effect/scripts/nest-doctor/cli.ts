import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    analyzeRepository,
    parseNestRuntimeLog,
    renderTerminal,
    runtimeFindings,
    toMermaid,
    toSarif,
} from './doctor'

type Format = 'terminal' | 'json' | 'sarif' | 'mermaid'
const args = process.argv.slice(2)
const command = args[0] && !args[0].startsWith('-') ? args[0] : 'scan'
const value = (name: string): string | undefined => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
}
const root = resolve(value('--root') ?? resolve(import.meta.dir, '../../../../..'))
const project = value('--project')
const format = (value('--format') ?? (command === 'graph' ? 'mermaid' : 'terminal')) as Format
const failOn = value('--fail-on') ?? 'never'

function print(valueToPrint: unknown): void {
    if (typeof valueToPrint === 'string') console.log(valueToPrint)
    else console.log(JSON.stringify(valueToPrint, null, 2))
}
function formatFindings(findings: ReturnType<typeof runtimeFindings>): unknown {
    if (format === 'json') return findings
    if (format === 'sarif') return toSarif(findings)
    return findings.map(item => [
        '[' + item.severity.toUpperCase() + '] ' + item.id + ' ' + item.title,
        '  ' + item.message,
        ...(item.evidence ?? []).map(x => '  evidence: ' + x),
        ...item.suggestions.map(x => '  fix: ' + x),
    ].join('\n')).join('\n\n')
}

if (command === 'logs') {
    const file = value('--file')
    const content = file && file !== '-' ? readFileSync(resolve(root, file), 'utf8') : readFileSync(0, 'utf8')
    const findings = runtimeFindings(parseNestRuntimeLog(content))
    print(findings.length ? formatFindings(findings) : 'No unresolved Nest dependency errors found in the supplied log.')
    if (findings.length > 0) process.exitCode = 1
} else {
    const result = analyzeRepository(root, project)
    if (command === 'scan') {
        if (format === 'json') print(result)
        else if (format === 'sarif') print(toSarif(result.findings))
        else if (format === 'mermaid') print(toMermaid(result.modules))
        else print(renderTerminal(result))
        const errors = result.findings.filter(x => x.severity === 'error').length
        const warnings = result.findings.filter(x => x.severity === 'warning').length
        if ((failOn === 'error' && errors > 0) || (failOn === 'warning' && errors + warnings > 0)) process.exitCode = 1
    } else if (command === 'graph') {
        if (format === 'json') print(result.modules)
        else if (format === 'sarif') print(toSarif(result.findings))
        else print(toMermaid(result.modules))
    } else if (command === 'references') {
        const token = args.find((x, i) => i > 0 && !x.startsWith('-') && args[i - 1] !== '--project' && args[i - 1] !== '--root' && args[i - 1] !== '--format') ?? ''
        const owners = result.modules.filter(m => m.providers.some(p => p.tokens.includes(token)))
        const consumers = result.findings.filter(f => (f.evidence ?? []).some(x => x.includes(token)) || f.message.includes(token))
        print({
            token,
            providers: owners.map(m => ({ module: m.name, file: m.file, project: m.project })),
            diagnostics: consumers,
            importedBy: result.modules.filter(m => m.imports.includes(token)).map(m => ({ module: m.name, file: m.file })),
        })
    } else if (command === 'explain') {
        const rule = args.find((x, i) => i > 0 && !x.startsWith('-')) ?? ''
        const matches = result.findings.filter(f => f.id === rule || f.rule === rule)
        if (matches.length) print(matches)
        else print({
            query: rule,
            message: 'No matching finding in the current scan. Rule IDs can be repeated for multiple consumers; query by rule name to see every occurrence.',
            knownRules: [...new Set(result.findings.map(f => f.rule))].sort(),
        })
    } else {
        console.error('Unknown command: ' + command)
        console.error('Usage: nest-doctor <scan|graph|references|explain|logs> [options]')
        process.exitCode = 2
    }
}
