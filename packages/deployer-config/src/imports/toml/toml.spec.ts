import { describe, expect, it } from 'vitest'

import { parseToml, TomlParseError } from './toml'

describe('bounded TOML parser', () => {
    it('parses tables, arrays of tables and scalar values', () => {
        const parsed = parseToml(`
# fly.toml
app = "acme-web"
primary_region = "iad"
count = 3
ratio = 1.5
enabled = true
tags = ["a", "b", 2]

[env]
NODE_ENV = "production"

[[services]]
internal_port = 8080
protocol = "tcp"

[[services.ports]]
port = 80

[[services]]
internal_port = 9090
protocol = "udp"

[[mounts]]
source = "data"
destination = "/data"

[processes]
web = "npm start"
`)
        expect(parsed.app).toBe('acme-web')
        expect(parsed.primary_region).toBe('iad')
        expect(parsed.count).toBe(3)
        expect(parsed.ratio).toBe(1.5)
        expect(parsed.enabled).toBe(true)
        expect(parsed.tags).toEqual(['a', 'b', 2])
        expect(parsed.env).toEqual({ NODE_ENV: 'production' })
        expect(parsed.services).toEqual([
            {
                internal_port: 8080,
                protocol: 'tcp',
                ports: [{ port: 80 }],
            },
            { internal_port: 9090, protocol: 'udp' },
        ])
        expect(parsed.mounts).toEqual([
            { source: 'data', destination: '/data' },
        ])
        expect(parsed.processes).toEqual({ web: 'npm start' })
    })

    it('parses basic-string escapes, literal strings and inline tables', () => {
        const parsed = parseToml(`
path = "C:\\\\tmp\\nnext"
literal = 'no \\ escapes'
inline = { cpu = 2, memory = "512mb", tags = ["x", "y"] }
`)
        expect(parsed.path).toBe('C:\\tmp\nnext')
        expect(parsed.literal).toBe('no \\ escapes')
        expect(parsed.inline).toEqual({
            cpu: 2,
            memory: '512mb',
            tags: ['x', 'y'],
        })
    })

    it('attaches a sub-table to the last array-of-tables entry', () => {
        const parsed = parseToml(`
[[services]]
name = "one"
[services.check]
path = "/one"

[[services]]
name = "two"
[services.check]
path = "/two"
`)
        expect(parsed.services).toEqual([
            { name: 'one', check: { path: '/one' } },
            { name: 'two', check: { path: '/two' } },
        ])
    })

    it.each([
        ['multi-line basic string', 'a = """x"""', /multi-line/],
        ['multi-line literal string', "a = '''x'''", /multi-line/],
        ['date', 'a = 2026-12-09', /dates and times/],
        ['time', 'a = 10:30:00', /dates and times/],
        ['hex integer', 'a = 0x10', /hexadecimal/],
        ['inf', 'a = inf', /inf and nan/],
        [
            'inline table across lines',
            'a = { b = 1,\n c = 2 }',
            /inline tables cannot span lines/,
        ],
    ])('rejects %s with a line/column issue', (_name, text, message) => {
        try {
            parseToml(text)
            throw new Error('expected the parser to reject the input')
        } catch (error: unknown) {
            expect(error).toBeInstanceOf(TomlParseError)
            const issue = (error as TomlParseError).issues[0]
            expect(issue?.message).toMatch(message)
            expect(issue?.line).toBeGreaterThan(0)
            expect(issue?.column).toBeGreaterThan(0)
        }
    })

    it('rejects duplicate keys and duplicate tables', () => {
        expect(() => parseToml('a = 1\na = 2\n')).toThrow(TomlParseError)
        expect(() => parseToml('[a]\nb = 1\n[a]\nc = 2\n')).toThrow(
            TomlParseError
        )
    })
})
