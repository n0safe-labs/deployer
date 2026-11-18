import { describe, expect, it } from 'vitest'

import {
    findRegistryCredential,
    imageRegistryHost,
    normalizeRegistryHost,
    resolveRegistryAuth,
    toRegistryAuthConfig,
    toRegistryConfig,
} from './registry-auth'

const credential = (host: string, username = 'bot') => ({
    host,
    username,
    password: 'secret',
})

describe('imageRegistryHost', () => {
    it('defaults an unqualified image to Docker Hub', () => {
        expect(imageRegistryHost('ubuntu:24.04')).toBe('docker.io')
        expect(imageRegistryHost('library/ubuntu')).toBe('docker.io')
    })

    it('reads a host with a port or a dot', () => {
        expect(imageRegistryHost('registry.example:5000/app:1')).toBe(
            'registry.example:5000'
        )
        expect(imageRegistryHost('ghcr.io/org/app')).toBe('ghcr.io')
        expect(imageRegistryHost('localhost/app')).toBe('localhost')
    })
})

describe('normalizeRegistryHost', () => {
    it('lower-cases, drops scheme, trailing slash and the Hub v1 path', () => {
        expect(normalizeRegistryHost(' https://GHCR.io/ ')).toBe('ghcr.io')
        expect(normalizeRegistryHost('https://index.docker.io/v1/')).toBe(
            'docker.io'
        )
        expect(normalizeRegistryHost('registry-1.docker.io')).toBe('docker.io')
    })
})

describe('findRegistryCredential', () => {
    it('matches Docker Hub aliases to the same credential', () => {
        expect(
            findRegistryCredential('ubuntu', [credential('index.docker.io')])
        ).not.toBeNull()
    })

    it('does not use another registry credential', () => {
        expect(
            findRegistryCredential('ghcr.io/org/app', [
                credential('registry.example'),
            ])
        ).toBeNull()
    })
})

describe('toRegistryAuthConfig', () => {
    it('uses the Docker Hub index URL as the server address', () => {
        expect(toRegistryAuthConfig(credential('docker.io'))).toEqual({
            username: 'bot',
            password: 'secret',
            serveraddress: 'https://index.docker.io/v1/',
        })
    })

    it('uses the host for a private registry', () => {
        expect(
            toRegistryAuthConfig(credential('registry.example:5000'))
        ).toEqual({
            username: 'bot',
            password: 'secret',
            serveraddress: 'registry.example:5000',
        })
    })
})

describe('resolveRegistryAuth', () => {
    it('returns null for a public image', () => {
        expect(resolveRegistryAuth('ubuntu', [])).toBeNull()
    })

    it('resolves the credential for a private image', () => {
        expect(
            resolveRegistryAuth('ghcr.io/org/app', [credential('ghcr.io')])
        ).toMatchObject({ username: 'bot' })
    })
})

describe('toRegistryConfig', () => {
    it('keys every credential by the address the engine sends it to', () => {
        expect(
            toRegistryConfig([
                credential('docker.io', 'hub'),
                credential('ghcr.io', 'gh'),
            ])
        ).toEqual({
            'https://index.docker.io/v1/': {
                username: 'hub',
                password: 'secret',
            },
            'ghcr.io': { username: 'gh', password: 'secret' },
        })
    })
})
