import { describe, expect, it } from 'vitest'

import {
    DEFAULT_AGENT_API_URL,
    McpConfigError,
    normalizeAgentApiUrl,
    readMcpConfig,
} from './config'

describe('readMcpConfig', () => {
    it('defaults the Agent API URL and ignores the old BFF URL variable', () => {
        expect(readMcpConfig({ DEPLOYER_API_TOKEN: 'tok' })).toEqual({
            agentApiUrl: DEFAULT_AGENT_API_URL,
            token: 'tok',
        })
        expect(DEFAULT_AGENT_API_URL).toBe('http://127.0.0.1:3114')
        expect(
            readMcpConfig({
                DEPLOYER_API_URL: 'https://api.example.com',
                DEPLOYER_API_TOKEN: 'tok',
            })
        ).toEqual({ agentApiUrl: DEFAULT_AGENT_API_URL, token: 'tok' })
    })

    it('reads DEPLOYER_AGENT_API_URL and ignores DEPLOYER_PROJECT_ID', () => {
        expect(
            readMcpConfig({
                DEPLOYER_AGENT_API_URL: 'https://agent.example.com/base/',
                DEPLOYER_API_TOKEN: 'tok',
                DEPLOYER_PROJECT_ID: 'project-1',
            })
        ).toEqual({
            agentApiUrl: 'https://agent.example.com/base',
            token: 'tok',
        })
    })

    it('requires a non-empty token', () => {
        expect(() => readMcpConfig({})).toThrow(McpConfigError)
        expect(() => readMcpConfig({})).toThrow(
            /DEPLOYER_API_TOKEN is required/u
        )
        expect(() => readMcpConfig({ DEPLOYER_API_TOKEN: '' })).toThrow(
            /DEPLOYER_API_TOKEN is required/u
        )
        expect(() => readMcpConfig({ DEPLOYER_API_TOKEN: '   ' })).toThrow(
            /DEPLOYER_API_TOKEN is required/u
        )
    })

    it('rejects whitespace anywhere in the token without echoing it', () => {
        const token = 'two words'
        expect(() =>
            readMcpConfig({
                DEPLOYER_AGENT_API_URL: 'https://api.example.com',
                DEPLOYER_API_TOKEN: token,
            })
        ).toThrow(/whitespace/u)

        try {
            readMcpConfig({ DEPLOYER_API_TOKEN: ` ${token} ` })
            expect.unreachable('expected token rejection')
        } catch (error) {
            expect(error).toBeInstanceOf(McpConfigError)
            expect((error as Error).message).not.toContain(token)
        }
    })

    it('rejects malformed, non-http(s), credentialed and query/fragment URLs', () => {
        const invalid: readonly [string, RegExp][] = [
            ['not a url', /absolute http/u],
            ['ftp://api.example.com', /http or https/u],
            [
                'https://user:pass@api.example.com',
                /must not contain credentials/u,
            ],
            ['https://user@api.example.com', /must not contain credentials/u],
            ['https://api.example.com/path?x=1', /query string or fragment/u],
            ['https://api.example.com/path#frag', /query string or fragment/u],
        ]
        for (const [url, pattern] of invalid) {
            expect(() =>
                readMcpConfig({
                    DEPLOYER_AGENT_API_URL: url,
                    DEPLOYER_API_TOKEN: 'tok',
                })
            ).toThrow(pattern)
        }
    })

    it('never includes the token in configuration errors', () => {
        const token = 'dk_super_secret_token_123456'
        try {
            readMcpConfig({
                DEPLOYER_AGENT_API_URL: 'https://api.example.com?token=1',
                DEPLOYER_API_TOKEN: token,
            })
            expect.unreachable('expected URL rejection')
        } catch (error) {
            expect(error).toBeInstanceOf(McpConfigError)
            expect((error as Error).message).not.toContain(token)
        }
    })
})

describe('normalizeAgentApiUrl', () => {
    it('keeps a base path and removes trailing slashes', () => {
        expect(normalizeAgentApiUrl('https://api.example.com/api/')).toBe(
            'https://api.example.com/api'
        )
        expect(normalizeAgentApiUrl('https://api.example.com/api///')).toBe(
            'https://api.example.com/api'
        )
        expect(normalizeAgentApiUrl('http://127.0.0.1:3007')).toBe(
            'http://127.0.0.1:3007'
        )
        expect(normalizeAgentApiUrl('http://127.0.0.1:3007/')).toBe(
            'http://127.0.0.1:3007'
        )
    })

    it('rejects query strings and fragments instead of stripping them', () => {
        expect(() =>
            normalizeAgentApiUrl('https://api.example.com/?x=1')
        ).toThrow(/query string or fragment/u)
        expect(() =>
            normalizeAgentApiUrl('https://api.example.com/#x')
        ).toThrow(/query string or fragment/u)
    })
})
