import { describe, expect, it } from 'vitest'

import {
    resolveBuiltinVariables,
    UnresolvedBuiltinVariable,
} from './environment-url-references'

const context = {
    self: {
        name: 'web',
        serviceId: '11111111-1111-4111-8111-111111111111',
        projectName: 'Agent Platform',
        projectId: '22222222-2222-4222-8222-222222222222',
        environment: 'production',
        environmentId: '55555555-5555-4555-8555-555555555555',
        environmentKind: 'stable' as const,
        previewName: null,
        groupName: 'Agent Platform',
        groupId: '66666666-6666-4666-8666-666666666666',
        healthPath: '/health',
        publicUrl: 'https://agent.sebille.net',
        port: 3000,
        source: {
            type: 'github',
            url: 'https://github.com/n0safe-labs/agent-platform',
            branch: 'main',
            tag: null,
            ref: 'main',
            commit: '3f9c2ab4d5e6f708192a3b4c5d6e7f8091a2b3c4',
            image: null,
        },
    },
    siblings: new Map([
        [
            'api',
            {
                name: 'api',
                serviceId: '33333333-3333-4333-8333-333333333333',
                port: 3005,
                publicUrl: 'https://agent.sebille.net/api',
            },
        ],
        [
            'db',
            {
                name: 'db',
                serviceId: '44444444-4444-4444-8444-444444444444',
                port: 5432,
                publicUrl: null,
            },
        ],
    ]),
}

describe('builtin variables in a deployment environment', () => {
    it('resolves public and internal URLs, identity and siblings', () => {
        expect(
            resolveBuiltinVariables(
                {
                    API_URL: '${services.api.PUBLIC_URL}',
                    WEB_URL: '${deployer.PUBLIC_URL}',
                    SELFLINK: '${{ self.url }}',
                    LEGACY: '${deployer.EXPOSED_URL}',
                    DATABASE_URL:
                        'postgres://app@${services.db.INTERNAL_HOST}:${services.db.PORT}/app',
                    BACKEND: '${services.api.INTERNAL_URL}',
                    WHO: '${deployer.SERVICE}-${deployer.PROJECT}-${deployer.ENVIRONMENT}',
                    IDS: '${deployer.SERVICE_ID}/${deployer.PROJECT_ID}',
                    PLAIN: 'https://example.com',
                },
                context
            )
        ).toEqual({
            API_URL: 'https://agent.sebille.net/api',
            WEB_URL: 'https://agent.sebille.net',
            SELFLINK: 'https://agent.sebille.net',
            LEGACY: 'https://agent.sebille.net',
            DATABASE_URL:
                'postgres://app@44444444-4444-4444-8444-444444444444:5432/app',
            BACKEND: 'http://33333333-3333-4333-8333-333333333333:3005',
            WHO: 'web-Agent Platform-production',
            IDS: '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222',
            PLAIN: 'https://example.com',
        })
    })

    it('keeps references another resolver owns', () => {
        expect(
            resolveBuiltinVariables({ TOKEN: '${{api.SOME_SECRET}}' }, context)
        ).toEqual({ TOKEN: '${{api.SOME_SECRET}}' })
    })

    it('fails loudly instead of leaving a variable it cannot fill', () => {
        expect(() =>
            resolveBuiltinVariables(
                { API_URL: '${services.ghost.PUBLIC_URL}' },
                context
            )
        ).toThrow(UnresolvedBuiltinVariable)

        expect(() =>
            resolveBuiltinVariables(
                { DB: '${services.db.PUBLIC_URL}' },
                context
            )
        ).toThrow(/has no value for this deployment/)

        expect(() =>
            resolveBuiltinVariables(
                { URL: '${deployer.PUBLIC_URL}' },
                { ...context, self: { ...context.self, publicUrl: null } }
            )
        ).toThrow(UnresolvedBuiltinVariable)
    })

    it('leaves values without a builtin token untouched', () => {
        expect(
            resolveBuiltinVariables({ A: 'plain', B: '$HOME' }, context)
        ).toEqual({
            A: 'plain',
            B: '$HOME',
        })
    })
})
