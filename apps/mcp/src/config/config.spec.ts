import { describe, expect, it } from 'vitest'

import {
    DEFAULT_API_URL,
    McpConfigError,
    normalizeApiUrl,
    readMcpConfig,
} from './config'

describe('readMcpConfig', () => {
    it('defaults the BFF origin and keeps the project default', () => {
        const config = readMcpConfig({
            DEPLOYER_API_TOKEN: 'dk_abcdefghijklmnop',
            DEPLOYER_PROJECT_ID: 'project-1',
        })
        expect(config).toEqual({
            apiUrl: DEFAULT_API_URL,
            token: 'dk_abcdefghijklmnop',
            projectId: 'project-1',
        })
    })

    it('requires a token', () => {
        expect(() => readMcpConfig({})).toThrow(McpConfigError)
        expect(() => readMcpConfig({})).toThrow(
            /DEPLOYER_API_TOKEN is required/u
        )
        expect(() => readMcpConfig({ DEPLOYER_API_TOKEN: '   ' })).toThrow(
            /DEPLOYER_API_TOKEN is required/u
        )
    })

    it('rejects whitespace in the token', () => {
        expect(() =>
            readMcpConfig({
                DEPLOYER_API_URL: 'https://api.example.com',
                DEPLOYER_API_TOKEN: 'two words',
            })
        ).toThrow(/whitespace/u)
    })

    it('rejects malformed and credential-bearing URLs', () => {
        expect(() =>
            readMcpConfig({
                DEPLOYER_API_URL: 'not a url',
                DEPLOYER_API_TOKEN: 'tok',
            })
        ).toThrow(/absolute http/u)

        expect(() =>
            readMcpConfig({
                DEPLOYER_API_URL: 'https://user:pass@api.example.com',
                DEPLOYER_API_TOKEN: 'tok',
            })
        ).toThrow(/must not contain credentials/u)

        expect(() =>
            readMcpConfig({
                DEPLOYER_API_URL: 'ftp://api.example.com',
                DEPLOYER_API_TOKEN: 'tok',
            })
        ).toThrow(/http or https/u)
    })
})

describe('normalizeApiUrl', () => {
    it('keeps a base path and removes trailing slashes', () => {
        expect(normalizeApiUrl('https://api.example.com/api/')).toBe(
            'https://api.example.com/api'
        )
        expect(normalizeApiUrl('http://127.0.0.1:3007')).toBe(
            'http://127.0.0.1:3007'
        )
    })
})
