import { describe, expect, it } from 'vitest'

import { redactText, sanitizeJsonObject, sanitizeJsonValue } from './sanitize'

describe('redactText', () => {
    it('redacts bearer tokens, API keys, JWTs and key/value credentials', () => {
        const jwt =
            'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.signature-value'
        const text = redactText(
            `Deploy failed Authorization: Bearer bearer-secret token=topsecret password="hunter2" secret=hidden api_key=key-value key dk_live_example ${jwt}`
        )

        expect(text).toContain('Deploy failed')
        for (const secret of [
            'bearer-secret',
            'topsecret',
            'hunter2',
            'hidden',
            'key-value',
            'dk_live_example',
            'eyJhbGciOiJIUzI1NiJ9',
            'signature-value',
        ]) {
            expect(text).not.toContain(secret)
        }
        expect(text).toContain('[REDACTED]')
    })

    it('preserves ordinary non-secret text', () => {
        expect(redactText('step completed in 12s')).toBe(
            'step completed in 12s'
        )
    })

    it('handles authorization headers and query parameters', () => {
        const text = redactText(
            'authorization: Bearer abcdef https://example.test/hook?token=query-secret&keep=yes'
        )

        expect(text).not.toContain('abcdef')
        expect(text).not.toContain('query-secret')
        expect(text).toContain('keep=yes')
        expect(text).toContain('[REDACTED]')
    })

    it('redacts URL credentials across schemes including empty usernames', () => {
        const text = redactText(
            [
                'postgres://pguser:pg-pass@db.internal/app',
                'postgresql://pg2user:pg2-pass@db2',
                'mongodb://mongo:mono-pass@mongo-host/db',
                'mongodb+srv://srvuser:srv-pass@cluster.example',
                'redis://:redis-pass@cache:6379',
                'rediss://user:rediss-pass@cache',
                'amqp://user:amqp-pass@mq',
                'amqps://user:amqps-pass@mq',
                'mysql://user:mysql-pass@sql',
                'mssql://user:mssql-pass@sql',
                'ssh://git:ssh-pass@host',
                'jdbc:postgresql://user:jdbc-pass@host/db',
            ].join(' ')
        )

        for (const secret of [
            'pg-pass',
            'pg2-pass',
            'mono-pass',
            'srv-pass',
            'redis-pass',
            'rediss-pass',
            'amqp-pass',
            'amqps-pass',
            'mysql-pass',
            'mssql-pass',
            'ssh-pass',
            'jdbc-pass',
        ]) {
            expect(text).not.toContain(secret)
        }
        expect(text).not.toContain('pguser')
        expect(text).not.toContain('srvuser')
        expect(text).toContain('postgres://[REDACTED]@db.internal/app')
        expect(text).toContain('mongodb+srv://[REDACTED]@cluster.example')
        expect(text).toContain('redis://[REDACTED]@cache:6379')
        expect(text).toContain('jdbc:postgresql://[REDACTED]@host/db')
    })

    it('redacts complete and truncated PEM private key blocks', () => {
        const text = redactText(
            [
                'start',
                '-----BEGIN RSA PRIVATE KEY-----\nRSA-BODY-SECRET\n-----END RSA PRIVATE KEY-----',
                '-----BEGIN EC PRIVATE KEY-----\nEC-BODY-SECRET\n-----END EC PRIVATE KEY-----',
                '-----BEGIN OPENSSH PRIVATE KEY-----\nOPENSSH-BODY-SECRET\n-----END OPENSSH PRIVATE KEY-----',
                '-----BEGIN PGP PRIVATE KEY BLOCK-----\nPGP-BODY-SECRET\n-----END PGP PRIVATE KEY BLOCK-----',
                'middle',
                '-----BEGIN RSA PRIVATE KEY-----\nTRUNCATED-BODY-SECRET',
            ].join('\n')
        )

        for (const secret of [
            'RSA-BODY-SECRET',
            'EC-BODY-SECRET',
            'OPENSSH-BODY-SECRET',
            'PGP-BODY-SECRET',
            'TRUNCATED-BODY-SECRET',
        ]) {
            expect(text).not.toContain(secret)
        }
        expect(text).toContain('start')
        expect(text).toContain('middle')
        expect(text).toContain('[REDACTED]')
        expect(redactText('-----BEGIN PRIVATE KEY-----')).toBe('[REDACTED]')
        expect(
            redactText('-----BEGIN RSA PRIVATE KEY-----\nTRUNCATED-BODY')
        ).not.toContain('TRUNCATED-BODY')
    })

    it('redacts extended assignments, prefixed keys and auth schemes', () => {
        const text = redactText(
            [
                'private_key=priv-snake-secret',
                'privateKey=priv-camel-secret',
                'private-key="priv-dash-secret"',
                'db_password=prefixed-password-secret',
                '/app_secret=prefixed-secret-value',
                'credentials=credential-secret',
                'dsn=dsn-secret-value',
                'connectionString=conn-camel-secret',
                'connection_string=conn-snake-secret',
                'connection-string=conn-dash-secret',
                'passphrase=passphrase-secret',
                'signing_key=sign-snake-secret',
                'signingKey=sign-camel-secret',
                'session=session-secret',
                'session_id=session-id-secret',
                'sessionId=session-camel-secret',
                'auth=auth-secret',
                'authentication=authn-secret',
                'auth_token=auth-token-snake-secret',
                'authToken=auth-token-camel-secret',
                'x-auth=x-auth-secret',
                'oauth=oauth-secret',
                'jwt=jwt-secret',
                'bearer=bearer-secret',
                'pwd=pwd-secret',
                'accountKey=account-key-secret',
                'SharedAccessKey=shared-access-secret',
                'sasToken=sas-token-secret',
                'sig=sig-secret',
                'signature=signature-secret',
                'Authorization: Digest username="Mufasa", realm="test", response="digest-response-secret"',
                'Proxy-Authorization: Negotiate TMPA-NEGOTIATE-SECRET',
                'Authorization: Basic basic-secret',
            ].join('\n')
        )

        for (const secret of [
            'priv-snake-secret',
            'priv-camel-secret',
            'priv-dash-secret',
            'prefixed-password-secret',
            'prefixed-secret-value',
            'credential-secret',
            'dsn-secret-value',
            'conn-camel-secret',
            'conn-snake-secret',
            'conn-dash-secret',
            'passphrase-secret',
            'sign-snake-secret',
            'sign-camel-secret',
            'session-secret',
            'session-id-secret',
            'session-camel-secret',
            'auth-secret',
            'authn-secret',
            'auth-token-snake-secret',
            'auth-token-camel-secret',
            'x-auth-secret',
            'oauth-secret',
            'jwt-secret',
            'bearer-secret',
            'pwd-secret',
            'account-key-secret',
            'shared-access-secret',
            'sas-token-secret',
            'sig-secret',
            'signature-secret',
            'digest-response-secret',
            'Mufasa',
            'TMPA-NEGOTIATE-SECRET',
            'basic-secret',
        ]) {
            expect(text).not.toContain(secret)
        }
        expect(text).toContain('[REDACTED]')
        expect(text).toContain('db_password=[REDACTED]')
        expect(text).toContain('/app_secret=[REDACTED]')
        expect(text).toContain('Authorization: [REDACTED]')
    })
})

describe('sanitizeJsonValue', () => {
    it('redacts sensitive keys and credential-shaped strings recursively', () => {
        const input = {
            deployment: {
                status: 'failed',
                errorMessage: 'Build failed token=topsecretvalue',
            },
            headers: {
                authorization: 'Bearer abcdefghijk',
                cookie: 'session=secret-cookie',
                'x-api-key': 'dk_live_secret',
                apiKey: 'api-key-secret',
            },
            environment: {
                name: 'production',
                value: 'environment-secret-value',
            },
            env: {
                value: 'env-secret-value',
                other: 'visible-value',
            },
            nested: {
                password: 'hunter2',
                token: 'plain-token',
                secretObject: { key: 'nested-secret' },
            },
            safe: ['build', 'healthy'],
        }

        const result = sanitizeJsonValue(input)
        const serialized = JSON.stringify(result)

        expect(serialized).not.toContain('topsecretvalue')
        expect(serialized).not.toContain('abcdefghijk')
        expect(serialized).not.toContain('secret-cookie')
        expect(serialized).not.toContain('dk_live_secret')
        expect(serialized).not.toContain('api-key-secret')
        expect(serialized).not.toContain('environment-secret-value')
        expect(serialized).not.toContain('env-secret-value')
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('plain-token')
        expect(serialized).not.toContain('nested-secret')

        expect(result).toMatchObject({
            headers: {
                authorization: '[REDACTED]',
                cookie: '[REDACTED]',
                'x-api-key': '[REDACTED]',
                apiKey: '[REDACTED]',
            },
            environment: {
                name: 'production',
                value: '[REDACTED]',
            },
            env: {
                value: '[REDACTED]',
                other: 'visible-value',
            },
            nested: {
                password: '[REDACTED]',
                token: '[REDACTED]',
                secretObject: '[REDACTED]',
            },
            safe: ['build', 'healthy'],
        })
        expect(result).toMatchObject({
            deployment: {
                status: 'failed',
                errorMessage: 'Build failed token=[REDACTED]',
            },
        })
    })

    it('redacts extended sensitive key variants across objects and arrays without flagging author', () => {
        const sensitive = {
            privateKey: 'key-private-camel',
            private_key: 'key-private-snake',
            'private-key': 'key-private-dash',
            signingKey: 'key-signing-camel',
            signing_key: 'key-signing-snake',
            'signing-key': 'key-signing-dash',
            credential: 'key-credential-single',
            credentials: 'key-credential-plural',
            dsn: 'key-dsn-value',
            connectionString: 'key-connection-camel',
            connection_string: 'key-connection-snake',
            'connection-string': 'key-connection-dash',
            passphrase: 'key-passphrase-value',
            session: 'key-session-value',
            sessionId: 'key-session-id-camel',
            session_id: 'key-session-id-snake',
            session_token: 'key-session-token-value',
            cookie: 'key-cookie-value',
            authorization: 'key-authorization-value',
            'x-auth': 'key-x-auth-value',
            xAuth: 'key-x-auth-camel-value',
            authToken: 'key-auth-token-camel-value',
            'auth token': 'key-auth-token-space-value',
            authentication: 'key-authentication-value',
            oauth: 'key-oauth-value',
            jwt: 'key-jwt-value',
            bearer: 'key-bearer-value',
            pwd: 'key-pwd-value',
            accountKey: 'key-account-key-value',
            SharedAccessKey: 'key-shared-access-key-value',
            sasToken: 'key-sas-token-value',
            signature: 'key-signature-value',
        }
        const input = {
            config: sensitive,
            list: [
                { privateKey: 'array-private-key-secret' },
                {
                    credentials: {
                        username: 'array-user',
                        password: 'array-password-secret',
                    },
                },
                { session_token: 'array-session-token-secret' },
            ],
            author: 'visible-author',
            authors: ['Ada Lovelace'],
            environment: {
                value: 'environment-value-secret',
                other: 'visible-environment-other',
            },
            env: {
                value: 'env-value-secret',
                other: 'visible-env-other',
            },
        }

        const result = sanitizeJsonValue(input)
        const serialized = JSON.stringify(result)

        for (const secret of Object.values(sensitive)) {
            expect(serialized).not.toContain(secret)
        }
        for (const secret of [
            'array-private-key-secret',
            'array-password-secret',
            'array-session-token-secret',
            'environment-value-secret',
            'env-value-secret',
        ]) {
            expect(serialized).not.toContain(secret)
        }
        expect(result).toMatchObject({
            config: Object.fromEntries(
                Object.keys(sensitive).map((key) => [key, '[REDACTED]'])
            ),
            list: [
                { privateKey: '[REDACTED]' },
                { credentials: '[REDACTED]' },
                { session_token: '[REDACTED]' },
            ],
            author: 'visible-author',
            authors: ['Ada Lovelace'],
            environment: {
                value: '[REDACTED]',
                other: 'visible-environment-other',
            },
            env: {
                value: '[REDACTED]',
                other: 'visible-env-other',
            },
        })
    })

    it('converts Date and BigInt and drops non-JSON values', () => {
        const result = sanitizeJsonValue({
            date: new Date('2026-01-02T03:04:05.000Z'),
            big: 12345678901234567890n,
            count: 3,
            ok: true,
            none: null,
            undefinedValue: undefined,
            fn: () => undefined,
            sym: Symbol('x'),
            nan: Number.NaN,
            infinite: Number.POSITIVE_INFINITY,
            list: [1, undefined, () => undefined, 2],
        })

        expect(result).toEqual({
            date: '2026-01-02T03:04:05.000Z',
            big: '12345678901234567890',
            count: 3,
            ok: true,
            none: null,
            nan: null,
            infinite: null,
            list: [1, 2],
        })
    })

    it('replaces cycles with a marker', () => {
        const node: Record<string, unknown> = { name: 'root' }
        node.self = node

        const result = sanitizeJsonValue(node)

        expect(result).toEqual({ name: 'root', self: '[Circular]' })
        expect(() => JSON.stringify(result)).not.toThrow()
    })

    it('bounds depth and string length', () => {
        const deep = { a: { b: { c: { d: 'deep-secret' } } } }

        const shallow = sanitizeJsonValue(deep, { maxDepth: 2 })
        expect(JSON.stringify(shallow)).not.toContain('deep-secret')
        expect(JSON.stringify(shallow)).toContain('[MaxDepth]')

        const long = 'abcdefghijklmnopqrstuvwxyz'
        const bounded = sanitizeJsonValue(
            { text: long, message: `token=secret ${long}` },
            { maxStringLength: 10 }
        )
        expect(bounded).toEqual({
            text: 'abcdefghij',
            message: 'token=[RED',
        })
    })

    it('bounds arrays and object keys with truncation markers', () => {
        expect(sanitizeJsonValue([1, 2, 3, 4], { maxArrayLength: 2 })).toEqual([
            1,
            2,
            '[Truncated]',
        ])
        expect(
            sanitizeJsonValue({ a: 1, b: 2, c: 3, d: 4 }, { maxObjectKeys: 2 })
        ).toEqual({ a: 1, b: 2, '[Truncated]': true })
        expect(sanitizeJsonValue([1], { maxArrayLength: 0 })).toEqual([
            '[Truncated]',
        ])
        expect(sanitizeJsonValue({ a: 1 }, { maxObjectKeys: 0 })).toEqual({
            '[Truncated]': true,
        })

        const large = sanitizeJsonValue({
            list: new Array(1500).fill('item'),
            map: Object.fromEntries(
                Array.from({ length: 1500 }, (_, index) => [
                    `key${String(index)}`,
                    index,
                ])
            ),
        }) as unknown as { list: unknown[]; map: Record<string, unknown> }
        expect(large.list).toHaveLength(1001)
        expect(large.list).toContain('[Truncated]')
        expect(large.map['[Truncated]']).toBe(true)
        expect(Object.keys(large.map)).toHaveLength(1001)
        expect(JSON.stringify(large).length).toBeLessThan(100_000)
    })

    it('sanitizes nested arrays and preserves shared non-cyclic references', () => {
        const nested = [
            [{ token: 'nested-array-token' }],
            [{ nested: [[{ password: 'deep-array-password' }]] }],
            'postgres://user:array-pass@db',
        ]
        expect(sanitizeJsonValue(nested)).toEqual([
            [{ token: '[REDACTED]' }],
            [{ nested: [[{ password: '[REDACTED]' }]] }],
            'postgres://[REDACTED]@db',
        ])

        const shared = { token: 'shared-token', safe: 'yes' }
        const list: unknown[] = []
        const root: Record<string, unknown> = {
            first: shared,
            second: shared,
            list,
        }
        list.push(root)
        expect(sanitizeJsonValue(root)).toEqual({
            first: { token: '[REDACTED]', safe: 'yes' },
            second: { token: '[REDACTED]', safe: 'yes' },
            list: ['[Circular]'],
        })
    })

    it('defends against __proto__ prototype pollution', () => {
        const input = JSON.parse(
            '{"__proto__":{"polluted":"proto-secret"},"constructor":{"prototype":{"polluted":"ctor-secret"}},"safe":"ok","password":"hunter2"}'
        ) as Record<string, unknown>
        const result = sanitizeJsonValue(input)
        const resultRecord = result as unknown as Record<string, unknown>

        expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
        expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
        expect(resultRecord.polluted).toBeUndefined()
        expect(resultRecord.safe).toBe('ok')
        expect(resultRecord.password).toBe('[REDACTED]')
        expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(
            true
        )
        expect(JSON.stringify(result)).not.toContain('hunter2')

        const nested = JSON.parse(
            '{"nested":{"__proto__":{"polluted":"nested-secret"}}}'
        ) as Record<string, unknown>
        const nestedResult = sanitizeJsonValue(nested) as unknown as {
            nested?: Record<string, unknown>
        }
        expect(Object.getPrototypeOf(nestedResult.nested)).toBe(
            Object.prototype
        )
        expect(nestedResult.nested?.polluted).toBeUndefined()
        expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
    })

    it('does not mutate the input value', () => {
        const input = {
            password: 'hunter2',
            nested: { value: 'x' },
            date: new Date('2026-01-01T00:00:00.000Z'),
        }
        const before = JSON.stringify(input)

        sanitizeJsonValue(input)

        expect(JSON.stringify(input)).toBe(before)
    })

    it('does not mutate inputs containing errors, cycles or nested arrays', () => {
        const cause = new Error('cause message')
        const error = new Error('root message')
        ;(error as Error & { cause?: unknown }).cause = cause
        const list = [{ password: 'hunter2' }]
        const input: Record<string, unknown> = {
            error,
            list,
            password: 'hunter2',
        }
        input.self = input

        const result = sanitizeJsonValue(input)

        expect(error.message).toBe('root message')
        expect((error as Error & { cause?: unknown }).cause).toBe(cause)
        expect(input.self).toBe(input)
        expect(input.password).toBe('hunter2')
        expect(list[0]).toEqual({ password: 'hunter2' })
        expect(JSON.stringify(result)).not.toContain('hunter2')
    })
})

describe('sanitizeJsonValue errors', () => {
    it('serializes root Errors with redacted fields and stack', () => {
        const error = new Error(
            'deploy failed postgres://user:err-pass@db token=err-token'
        )
        error.name = 'DeployError'

        const result = sanitizeJsonValue(error) as unknown as Record<
            string,
            unknown
        >
        const serialized = JSON.stringify(result)

        expect(result.name).toBe('DeployError')
        expect(result.message).toBe(
            'deploy failed postgres://[REDACTED]@db token=[REDACTED]'
        )
        expect(typeof result.stack).toBe('string')
        expect(serialized).not.toContain('err-pass')
        expect(serialized).not.toContain('err-token')
        expect(() => JSON.stringify(result)).not.toThrow()
    })

    it('serializes nested Errors in objects and arrays', () => {
        const result = sanitizeJsonValue({
            error: new Error('nested failure password=nested-secret'),
            errors: [new Error('array failure redis://:array-pass@cache')],
            context: {
                detail: new Error('context failure secret=context-secret'),
            },
        })
        const serialized = JSON.stringify(result)

        expect(result).toMatchObject({
            error: {
                name: 'Error',
                message: 'nested failure password=[REDACTED]',
            },
            errors: [
                {
                    name: 'Error',
                    message: 'array failure redis://[REDACTED]@cache',
                },
            ],
            context: {
                detail: {
                    name: 'Error',
                    message: 'context failure secret=[REDACTED]',
                },
            },
        })
        for (const secret of [
            'nested-secret',
            'array-pass',
            'context-secret',
        ]) {
            expect(serialized).not.toContain(secret)
        }
    })

    it('handles Error.cause chains and cause cycles', () => {
        const inner = new Error('inner failure token=inner-token')
        const outer = new Error('outer failure')
        ;(outer as Error & { cause?: unknown }).cause = inner

        const result = sanitizeJsonValue(outer)
        const serialized = JSON.stringify(result)
        expect(result).toMatchObject({
            name: 'Error',
            message: 'outer failure',
            cause: {
                name: 'Error',
                message: 'inner failure token=[REDACTED]',
            },
        })
        expect(serialized).not.toContain('inner-token')

        const cyclic = new Error('cyclic failure')
        ;(cyclic as Error & { cause?: unknown }).cause = cyclic
        const cyclicResult = sanitizeJsonValue(cyclic)
        expect(cyclicResult).toMatchObject({
            name: 'Error',
            message: 'cyclic failure',
            cause: '[Circular]',
        })
        expect(() => JSON.stringify(cyclicResult)).not.toThrow()
    })

    it('serializes AggregateError errors', () => {
        const aggregate = new AggregateError(
            [
                new Error('first failure'),
                new Error('second token=aggregate-token'),
            ],
            'aggregate failure secret=aggregate-secret'
        )

        const result = sanitizeJsonValue(aggregate) as unknown as {
            name?: string
            message?: string
            errors?: unknown[]
        }
        const serialized = JSON.stringify(result)

        expect(result.name).toBe('AggregateError')
        expect(result.message).toBe('aggregate failure secret=[REDACTED]')
        expect(result.errors).toHaveLength(2)
        expect(result.errors?.[0]).toMatchObject({
            name: 'Error',
            message: 'first failure',
        })
        expect(result.errors?.[1]).toMatchObject({
            name: 'Error',
            message: 'second token=[REDACTED]',
        })
        expect(serialized).not.toContain('aggregate-token')
        expect(serialized).not.toContain('aggregate-secret')
    })

    it('serializes log-like objects with nested Error, headers and DSN messages', () => {
        const log = {
            level: 'error',
            message:
                'request failed postgres://user:log-pass@db token=log-token',
            headers: {
                authorization: 'Bearer header-secret',
                cookie: 'session=log-cookie-secret',
                'x-auth': 'x-auth-secret',
            },
            error: new Error('worker failed redis://:worker-pass@cache'),
            context: {
                dsn: 'postgres://user:context-dsn-secret@db',
                safe: 'kept',
            },
        }

        const result = sanitizeJsonValue(log)
        const serialized = JSON.stringify(result)

        for (const secret of [
            'log-pass',
            'log-token',
            'header-secret',
            'log-cookie-secret',
            'x-auth-secret',
            'worker-pass',
            'context-dsn-secret',
        ]) {
            expect(serialized).not.toContain(secret)
        }
        expect(result).toMatchObject({
            level: 'error',
            message: 'request failed postgres://[REDACTED]@db token=[REDACTED]',
            headers: {
                authorization: '[REDACTED]',
                cookie: '[REDACTED]',
                'x-auth': '[REDACTED]',
            },
            error: {
                name: 'Error',
                message: 'worker failed redis://[REDACTED]@cache',
            },
            context: { dsn: '[REDACTED]', safe: 'kept' },
        })
    })
})

describe('sanitizeJsonObject', () => {
    it('returns redacted plain objects', () => {
        expect(
            sanitizeJsonObject({
                id: 'resource-1',
                password: 'hunter2',
                environment: { value: 'secret-value', name: 'prod' },
            })
        ).toEqual({
            id: 'resource-1',
            password: '[REDACTED]',
            environment: { value: '[REDACTED]', name: 'prod' },
        })
    })

    it('wraps arrays and non-objects and handles self-cycles at the root', () => {
        expect(sanitizeJsonObject([1, { token: 'x' }])).toEqual({
            items: [1, { token: '[REDACTED]' }],
        })
        expect(sanitizeJsonObject('plain')).toEqual({ value: 'plain' })
        expect(
            sanitizeJsonObject(new Date('2026-01-01T00:00:00.000Z'))
        ).toEqual({ value: '2026-01-01T00:00:00.000Z' })

        const cyclic: Record<string, unknown> = { id: 'root' }
        cyclic.self = cyclic
        expect(sanitizeJsonObject(cyclic)).toEqual({
            id: 'root',
            self: '[Circular]',
        })
    })

    it('accepts sanitize options for bounds and string length', () => {
        expect(
            sanitizeJsonObject({ a: 1, b: 2, c: 3 }, { maxObjectKeys: 2 })
        ).toEqual({ a: 1, b: 2, '[Truncated]': true })
        expect(sanitizeJsonObject([1, 2, 3], { maxArrayLength: 2 })).toEqual({
            items: [1, 2, '[Truncated]'],
        })
        expect(
            sanitizeJsonObject('token=secret-value', { maxStringLength: 10 })
        ).toEqual({ value: 'token=[RED' })
    })

    it('serializes root Error values instead of an empty object', () => {
        const result = sanitizeJsonObject(
            new Error('object failure token=obj-token')
        )

        expect(result).toMatchObject({
            value: {
                name: 'Error',
                message: 'object failure token=[REDACTED]',
            },
        })
        expect(JSON.stringify(result)).not.toContain('obj-token')
    })
})
