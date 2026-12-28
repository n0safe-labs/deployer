import { describe, expect, it } from 'vitest'

import {
    TRAEFIK_ACCESS_LOG_ARGS,
    TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS,
    TRAEFIK_ENCODED_CHARACTER_OPTIONS,
    traefikEncodedCharacterArgs,
} from './schemas'

const SAFE_HEADERS = [
    'User-Agent',
    'X-Request-Id',
    'X-Forwarded-For',
    'X-Real-Ip',
    'Content-Type',
    'Accept',
    'Content-Length',
] as const

describe('Traefik access-log policy (DL-102)', () => {
    it('captures only the safe minimal header set', () => {
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).toEqual(SAFE_HEADERS)
    })

    it('never captures credentials, auth, cookies or URL-bearing headers', () => {
        for (const header of TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS) {
            expect(header).not.toMatch(
                /authorization|cookie|token|api[-_]?key|secret|referer|location/i
            )
        }
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).not.toContain(
            'Authorization'
        )
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).not.toContain('Cookie')
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).not.toContain('Set-Cookie')
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).not.toContain('Referer')
        expect(TRAEFIK_ACCESS_LOG_CAPTURED_HEADERS).not.toContain('Location')
    })

    it('emits JSON logs with drop-by-default headers and query parameters', () => {
        expect(TRAEFIK_ACCESS_LOG_ARGS).toEqual([
            '--accesslog=true',
            '--accesslog.format=json',
            '--accesslog.fields.headers.defaultmode=drop',
            '--accesslog.fields.queryparameters.defaultmode=drop',
            ...SAFE_HEADERS.map(
                (header) =>
                    `--accesslog.fields.headers.names.${header}=keep`
            ),
        ])
    })

    it('explicitly keeps no credential/auth/API-key header', () => {
        const keeps = TRAEFIK_ACCESS_LOG_ARGS.filter((arg) =>
            arg.startsWith('--accesslog.fields.headers.names.')
        )
        expect(keeps).toHaveLength(SAFE_HEADERS.length)
        for (const arg of keeps) {
            expect(arg).toMatch(/=keep$/)
            expect(arg).not.toMatch(
                /authorization|cookie|set-cookie|token|api[-_]?key|secret|referer|location/i
            )
        }
    })
})

describe('Traefik encoded-character reject-all policy (DL-099)', () => {
    const sevenFalse = [
        'allowencodedslash',
        'allowencodedbackslash',
        'allowencodednullcharacter',
        'allowencodedsemicolon',
        'allowencodedpercent',
        'allowencodedquestionmark',
        'allowencodedhash',
    ]

    it('declares exactly the seven reject options', () => {
        expect([...TRAEFIK_ENCODED_CHARACTER_OPTIONS]).toEqual(sevenFalse)
    })

    it('returns exactly seven =false flags for one entrypoint', () => {
        const args = traefikEncodedCharacterArgs(['web'])
        expect(args).toEqual(
            sevenFalse.map(
                (option) =>
                    `--entrypoints.web.http.encodedcharacters.${option}=false`
            )
        )
        expect(args).toHaveLength(7)
        expect(args.some((arg) => arg.endsWith('=true'))).toBe(false)
    })

    it('keeps entrypoint ordering stable and groups seven flags per entrypoint', () => {
        const args = traefikEncodedCharacterArgs([
            'local',
            'private',
            'public',
            'public-tls',
        ])
        expect(args).toHaveLength(28)
        expect(args).toEqual([
            ...sevenFalse.map(
                (option) =>
                    `--entrypoints.local.http.encodedcharacters.${option}=false`
            ),
            ...sevenFalse.map(
                (option) =>
                    `--entrypoints.private.http.encodedcharacters.${option}=false`
            ),
            ...sevenFalse.map(
                (option) =>
                    `--entrypoints.public.http.encodedcharacters.${option}=false`
            ),
            ...sevenFalse.map(
                (option) =>
                    `--entrypoints.public-tls.http.encodedcharacters.${option}=false`
            ),
        ])
        expect(args.some((arg) => arg.endsWith('=true'))).toBe(false)
    })

    it('returns no flags for an empty entrypoint list', () => {
        expect(traefikEncodedCharacterArgs([])).toEqual([])
    })
})
