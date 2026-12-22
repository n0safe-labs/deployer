import { describe, expect, it } from 'vitest'

import {
    CONNECTOR_ERROR_MAX,
    CONNECTOR_HISTORY_SQL_MAX,
    CONNECTOR_QUERY_MAX_BYTES,
    boundConnectorReason,
    buildBoundedReadOnlySql,
    connectorServerLabel,
    driverManualPath,
    normalizeConnectorDialect,
    redactSqlForHistory,
    resolveQueryLimits,
    sanitizeConnectorError,
    validateConnectorConfig,
    validateReadOnlySql,
} from './connectors.rules'

describe('connector dialect and field validation', () => {
    it('normalizes postgres/postgresql and rejects unknown dialects', () => {
        expect(normalizeConnectorDialect('postgres')).toBe('postgres')
        expect(normalizeConnectorDialect('PostgreSQL')).toBe('postgres')
        expect(normalizeConnectorDialect('mysql')).toBe('mysql')
        expect(normalizeConnectorDialect('sqlite')).toBe('sqlite')
        expect(normalizeConnectorDialect('oracle')).toBeNull()
    })

    it('defaults postgres port/ssl and requires a password on create', () => {
        const result = validateConnectorConfig({
            dialect: 'postgresql',
            host: 'db.internal',
            database: 'analytics',
            username: 'reader',
            password: 'secret-value',
            options: { application: 'console' },
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.fields).toMatchObject({
            dialect: 'postgres',
            host: 'db.internal',
            port: 5432,
            database: 'analytics',
            username: 'reader',
            sslMode: 'prefer',
        })
        expect(result.password).toBe('secret-value')
        expect(
            validateConnectorConfig({
                dialect: 'postgres',
                host: 'db.internal',
                database: 'analytics',
                username: 'reader',
            }).ok
        ).toBe(false)
    })

    it('defaults mysql port and accepts an existing secret on update', () => {
        const result = validateConnectorConfig({
            dialect: 'mysql',
            host: 'mysql.internal',
            port: 3307,
            database: 'reports',
            username: 'reader',
            sslMode: 'require',
            hasExistingSecret: true,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.fields.port).toBe(3307)
        expect(result.fields.sslMode).toBe('require')
        expect(result.password).toBeNull()
        const defaulted = validateConnectorConfig({
            dialect: 'mysql',
            host: 'mysql.internal',
            database: 'reports',
            username: 'reader',
            password: 'x',
        })
        expect(defaulted.ok && defaulted.fields.port).toBe(3306)
    })

    it('validates sqlite as a file path without host/port/username/ssl', () => {
        const ok = validateConnectorConfig({
            dialect: 'sqlite',
            database: '/data/reporting.db',
        })
        expect(ok.ok).toBe(true)
        if (!ok.ok) return
        expect(ok.fields).toMatchObject({
            dialect: 'sqlite',
            host: null,
            port: null,
            username: null,
            sslMode: 'disable',
        })
        expect(
            validateConnectorConfig({
                dialect: 'sqlite',
                database: '/data/reporting.db',
                host: 'not-allowed',
            }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({
                dialect: 'sqlite',
                database: '/data/reporting.db',
                sslMode: 'require',
            }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({
                dialect: 'sqlite',
                database: 'postgres://u:p@h/db',
            }).ok
        ).toBe(false)
    })

    it('rejects credential-bearing hosts, bad ports and malformed options', () => {
        const base = {
            dialect: 'postgres',
            host: 'db.internal',
            database: 'analytics',
            username: 'reader',
            password: 'secret-value',
        }
        expect(
            validateConnectorConfig({ ...base, host: 'user:pass@db' }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({ ...base, host: 'postgres://db' }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({ ...base, host: 'db internal' }).ok
        ).toBe(false)
        expect(validateConnectorConfig({ ...base, port: 0 }).ok).toBe(false)
        expect(validateConnectorConfig({ ...base, port: 70000 }).ok).toBe(false)
        expect(
            validateConnectorConfig({
                ...base,
                options: { nested: { a: { b: { c: 1 } } } },
            }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({
                ...base,
                options: JSON.parse('{"__proto__":"x"}') as Record<
                    string,
                    unknown
                >,
            }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({ ...base, options: { n: Number.NaN } }).ok
        ).toBe(false)
        expect(
            validateConnectorConfig({ ...base, sslMode: 'sometimes' }).ok
        ).toBe(false)
    })
})

describe('query limits', () => {
    it('defaults to 200 rows and 5000ms and rejects values over the caps', () => {
        expect(resolveQueryLimits()).toEqual({
            ok: true,
            limits: { maxRows: 200, timeoutMs: 5000 },
        })
        expect(resolveQueryLimits({ maxRows: 10, timeoutMs: 250 })).toEqual({
            ok: true,
            limits: { maxRows: 10, timeoutMs: 250 },
        })
        expect(resolveQueryLimits({ maxRows: 201 }).ok).toBe(false)
        expect(resolveQueryLimits({ timeoutMs: 5001 }).ok).toBe(false)
        expect(resolveQueryLimits({ timeoutMs: 50 }).ok).toBe(false)
    })
})

const allowedSql = [
    'SELECT 1',
    "select * from users where name = 'DROP TABLE x; --'",
    'SELECT 1;',
    'SELECT $$; DROP TABLE x$$',
    'SELECT $tag$DROP TABLE x$tag$',
    'SELECT "delete" FROM "update"',
    'SELECT 1 /* ; DROP TABLE x */',
    'SELECT 1 -- ; DROP TABLE x',
    'SHOW search_path',
    'DESCRIBE users',
    'EXPLAIN SELECT * FROM users',
    "SELECT REPLACE(name, 'a', 'b') FROM t",
    'SELECT 1; -- trailing comment',
]

const rejectedSql: readonly [string, string][] = [
    ['INSERT INTO t VALUES (1)', 'insert'],
    ['UPDATE t SET a = 1', 'update'],
    ['DELETE FROM t', 'delete'],
    ['DROP TABLE t', 'drop'],
    ['ALTER TABLE t ADD COLUMN a int', 'alter'],
    ['CREATE TABLE t (id int)', 'create'],
    ['TRUNCATE t', 'truncate'],
    ['GRANT SELECT ON t TO u', 'grant'],
    ['REVOKE SELECT ON t FROM u', 'revoke'],
    ['CALL proc()', 'call'],
    ['COPY t TO STDOUT', 'copy'],
    ['VACUUM', 'vacuum'],
    ['ANALYZE t', 'analyze'],
    ['SET search_path = x', 'set'],
    ['BEGIN', 'begin'],
    ['COMMIT', 'commit'],
    ['ROLLBACK', 'rollback'],
    ['EXPLAIN ANALYZE SELECT 1', 'explain analyze'],
    ['EXPLAIN (ANALYZE) SELECT 1', 'explain parenthesized'],
    ['SELECT 1; SELECT 2', 'multiple selects'],
    ['SELECT 1; DROP TABLE t', 'multiple statements'],
    ['SELECT 1;;', 'double semicolon'],
    ['SHOW search_path; SELECT 1', 'show multiple'],
    ['WITH x AS (SELECT 1) SELECT * FROM x', 'cte'],
    ['SELECT * INTO new_table FROM t', 'select into'],
    ['SELECT * FROM t FOR SHARE', 'for share'],
    ["SELECT nextval('seq')", 'nextval'],
    ['SELECT 1 /* unterminated', 'unterminated block comment'],
    ["SELECT 'unterminated", 'unterminated string'],
    ['SELECT $$unterminated', 'unterminated dollar'],
    ['SEL/**/ECT 1', 'comment splitting keyword'],
    ['DO $$ BEGIN DELETE FROM t; END $$', 'do block'],
    ['; SELECT 1', 'leading semicolon'],
    ['VALUES (1)', 'values'],
    ['SELECT 1 /* ; */ DROP TABLE x', 'unsafe after comment'],
    ['SELECT 1\0', 'nul byte'],
]

describe('read-only SQL validation matrix', () => {
    it.each(allowedSql)('allows safe single statement: %s', (sql) => {
        const result = validateReadOnlySql(sql)
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.normalizedSql.endsWith(';')).toBe(false)
            expect(result.leadingKeyword).toMatch(
                /^(SELECT|SHOW|DESCRIBE|EXPLAIN)$/
            )
        }
    })

    it.each(rejectedSql)('refuses unsafe statement (%s): %s', (sql) => {
        const result = validateReadOnlySql(sql)
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.code).toBe('query_not_read_only')
            expect(result.reason.length).toBeGreaterThan(0)
        }
    })

    it('strips exactly the trailing semicolon from the normalized SQL', () => {
        const result = validateReadOnlySql('  SELECT 1;  ')
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.normalizedSql).toBe('SELECT 1')
    })

    it('rejects empty, comment-only and semicolon-only statements as empty', () => {
        for (const sql of [
            '',
            '   ',
            '-- only a comment',
            '/* comment */',
            ';',
        ]) {
            const result = validateReadOnlySql(sql)
            expect(result.ok).toBe(false)
            if (!result.ok) expect(result.code).toBe('query_empty')
        }
    })

    it('enforces the 16 KiB statement byte cap', () => {
        const over = `SELECT '${'x'.repeat(CONNECTOR_QUERY_MAX_BYTES)}'`
        const result = validateReadOnlySql(over)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.code).toBe('query_too_long')
    })
})

describe('history SQL redaction and credential-free errors', () => {
    it('redacts string and dollar literals and strips comments', () => {
        const redacted = redactSqlForHistory(
            "SELECT * FROM users WHERE password = 'super-secret' AND note = $$token-abc$$ -- password=hidden\n"
        )
        expect(redacted).not.toContain('super-secret')
        expect(redacted).not.toContain('token-abc')
        expect(redacted).not.toContain('hidden')
        expect(redacted).toContain("'?'")
        expect(redacted).toContain('SELECT * FROM users')
    })

    it('bounds the history SQL and survives unterminated literals', () => {
        const long = `SELECT ${'y'.repeat(9000)}`
        const redacted = redactSqlForHistory(long)
        expect(redacted.length).toBeLessThanOrEqual(CONNECTOR_HISTORY_SQL_MAX)
        expect(redacted.endsWith('…')).toBe(true)
        expect(
            redactSqlForHistory("SELECT 'unterminated secret")
        ).not.toContain('secret')
        expect(redactSqlForHistory('SELECT 1 /* secret')).not.toContain(
            'secret'
        )
    })

    it('redacts credentials from URLs, key/value pairs, bearers and supplied secrets', () => {
        const message =
            'connect failed postgres://app:supersecret@db.internal:5432/app password=hunter2 token: abc123 Authorization: Bearer eyJhbGciOi.my-token and literal my-pass'
        const clean = sanitizeConnectorError(message, ['my-pass'])
        expect(clean).not.toContain('supersecret')
        expect(clean).not.toContain('hunter2')
        expect(clean).not.toContain('abc123')
        expect(clean).not.toContain('my-token')
        expect(clean).not.toContain('my-pass')
        expect(clean.length).toBeLessThanOrEqual(CONNECTOR_ERROR_MAX)
    })

    it('fails closed when reading a hostile error message throws', () => {
        const hostile = {
            get message(): string {
                throw new Error('boom password=secret')
            },
        }
        expect(sanitizeConnectorError(hostile)).toBe(
            'database connector driver failed'
        )
        expect(sanitizeConnectorError(undefined)).toBe(
            'database connector driver failed'
        )
        expect(sanitizeConnectorError('   ')).toBe(
            'database connector driver failed'
        )
    })

    it('bounds known-safe reasons and names manual paths', () => {
        expect(
            boundConnectorReason('a'.repeat(1000)).length
        ).toBeLessThanOrEqual(CONNECTOR_ERROR_MAX)
        expect(driverManualPath('postgres')).toContain('psql')
        expect(driverManualPath('mysql')).toContain('mysql')
        expect(driverManualPath('sqlite')).toContain('sqlite3')
        expect(driverManualPath('oracle')).toContain('manually')
        expect(
            connectorServerLabel({
                dialect: 'postgres',
                host: 'db.internal',
                port: 5432,
                database: 'app',
            })
        ).toBe('db.internal:5432')
    })
})

describe('dialect-aware comment and escape handling', () => {
    it('strips permitted comments from normalizedSql instead of executing them', () => {
        expect(
            validateReadOnlySql('SELECT 1 /* ; DROP TABLE x */', 'postgres')
        ).toMatchObject({ ok: true, normalizedSql: 'SELECT 1' })
        expect(
            validateReadOnlySql('SELECT 1 -- ; DROP TABLE x', 'postgres')
        ).toMatchObject({ ok: true, normalizedSql: 'SELECT 1' })
        expect(
            validateReadOnlySql('SELECT 1; -- trailing comment', 'postgres')
        ).toMatchObject({ ok: true, normalizedSql: 'SELECT 1' })
        expect(
            validateReadOnlySql('SELECT 1 # ; DROP TABLE x', 'mysql')
        ).toMatchObject({ ok: true, normalizedSql: 'SELECT 1' })

        const multiline = validateReadOnlySql(
            'SELECT a --comment\nFROM t',
            'postgres'
        )
        expect(multiline.ok).toBe(true)
        if (multiline.ok) {
            expect(multiline.normalizedSql).not.toContain('comment')
            expect(multiline.normalizedSql).toContain('FROM t')
        }
        const sqlite = validateReadOnlySql('SELECT 1 /* x */ + 2', 'sqlite')
        expect(sqlite.ok).toBe(true)
        if (sqlite.ok) {
            expect(sqlite.normalizedSql).not.toContain('/*')
            expect(sqlite.normalizedSql).toContain('+ 2')
        }
    })

    it.each([
        ['SELECT 1 /*! ; DROP TABLE t */', 'postgres'],
        ['SELECT 1 /*!50000 DROP TABLE t */', 'mysql'],
        ['/*!50000 DROP TABLE t */', 'mysql'],
        ['SELECT 1 /*+ hint */', 'mysql'],
        ['SELECT 1 /* /* nested */ */', 'postgres'],
        ['SELECT 1 /* nested /* inner */', 'mysql'],
        ['SELECT 1; DELETE FROM t', 'mysql'],
        ['SELECT 1 # ; DROP TABLE t', 'postgres'],
        ['SELECT 1 --x; DROP TABLE t', 'mysql'],
        ['SELECT "a\\"; DROP TABLE t"', 'mysql'],
        ['SELECT $$; DROP TABLE t$$', 'mysql'],
        ['SELECT $$; DROP TABLE t$$', 'sqlite'],
        ["SELECT 'a\\'; DROP TABLE t; --'", 'postgres'],
        ['SELECT * FROM t FOR UPDATE', 'postgres'],
        ["SELECT * FROM t INTO OUTFILE '/tmp/x'", 'mysql'],
        ['SELECT SLEEP(5)', 'mysql'],
        ['SELECT * FROM t LOCK IN SHARE MODE', 'mysql'],
        ['SELECT 1; SELECT 2', 'sqlite'],
        ["SELECT 'unterminated", 'mysql'],
        ['SELECT `unterminated', 'mysql'],
    ])('refuses dialect smuggling (%s) for %s', (sql, dialect) => {
        const result = validateReadOnlySql(sql, dialect)
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.code).toBe('query_not_read_only')
            expect(result.reason.length).toBeGreaterThan(0)
        }
    })

    it('handles mysql escapes/# and postgres dollars/-- differently per dialect', () => {
        const mysqlString = validateReadOnlySql(
            "SELECT 'it\\'s secret'",
            'mysql'
        )
        expect(mysqlString.ok).toBe(true)
        expect(
            validateReadOnlySql("SELECT 'it\\'s secret'", 'postgres').ok
        ).toBe(false)

        const mysqlDashed = validateReadOnlySql(
            'SELECT 1 --x ; DROP TABLE t',
            'mysql'
        )
        expect(mysqlDashed.ok).toBe(false)
        expect(
            validateReadOnlySql('SELECT 1 --x ; DROP TABLE t', 'postgres')
        ).toMatchObject({ ok: true, normalizedSql: 'SELECT 1' })
        expect(validateReadOnlySql('SELECT 1 --x', 'mysql').ok).toBe(true)

        expect(
            validateReadOnlySql('SELECT $$; DROP TABLE t$$', 'postgres').ok
        ).toBe(true)
        expect(
            validateReadOnlySql('SELECT $$; DROP TABLE t$$', 'mysql').ok
        ).toBe(false)
    })

    it('builds a bounded outer LIMIT for SELECT and leaves non-wrappable introspection unwrapped', () => {
        const select = validateReadOnlySql(
            'SELECT * FROM t /* comment */;',
            'postgres'
        )
        expect(select.ok).toBe(true)
        if (!select.ok) return
        expect(buildBoundedReadOnlySql(select, 2)).toBe(
            'SELECT * FROM (SELECT * FROM t) AS deployer_readonly LIMIT 3'
        )
        expect(buildBoundedReadOnlySql(select, 500)).toContain('LIMIT 201')

        const show = validateReadOnlySql('SHOW search_path', 'postgres')
        expect(show.ok).toBe(true)
        if (show.ok) {
            expect(buildBoundedReadOnlySql(show, 10)).toBe('SHOW search_path')
        }
        const explain = validateReadOnlySql('EXPLAIN SELECT 1', 'postgres')
        expect(explain.ok).toBe(true)
        if (explain.ok) {
            expect(buildBoundedReadOnlySql(explain, 10)).toBe(
                'EXPLAIN SELECT 1'
            )
        }
    })

    it('redacts comments/escaped strings consistently per dialect', () => {
        const mysqlString = redactSqlForHistory(
            "SELECT 'it\\'s secret' # hidden /*!50000 secret2 */",
            'mysql'
        )
        expect(mysqlString).not.toContain('secret')
        expect(mysqlString).not.toContain('hidden')
        expect(mysqlString).not.toContain('secret2')
        expect(mysqlString).toContain("'?'")

        const mysqlDouble = redactSqlForHistory(
            'SELECT "it\\"s secret"',
            'mysql'
        )
        expect(mysqlDouble).not.toContain('secret')
        expect(mysqlDouble).toContain('"?"')

        expect(
            redactSqlForHistory("SELECT 1 --x WHERE p = 'secret'", 'mysql')
        ).not.toContain('secret')
        expect(
            redactSqlForHistory('SELECT 1 --x secret', 'postgres')
        ).not.toContain('secret')
        expect(
            redactSqlForHistory('SELECT 1 /*!50000 secret */', 'mysql')
        ).toBe('SELECT 1')
        expect(
            redactSqlForHistory(
                'SELECT 1 /* outer /* inner secret */ */',
                'postgres'
            )
        ).not.toContain('secret')
        expect(
            redactSqlForHistory('SELECT $$secret$$', 'postgres')
        ).not.toContain('secret')
    })
})
