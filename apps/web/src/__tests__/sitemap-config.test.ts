import { createRequire } from 'node:module'
import path from 'node:path'
import { cwd, env } from 'node:process'

import { afterEach, describe, expect, it, vi } from 'vitest'

// `import.meta.url` is not a file URL under the jsdom environment, so anchor the
// require at the web app's working directory instead.
const configPath = path.resolve(cwd(), 'next-sitemap.config.js')
const nodeRequire = createRequire(configPath)
const PRIVATE_ROUTES = [
    '/dashboard',
    '/manage',
    '/auth',
    '/device',
    '/settings',
    '/profile',
    '/setup',
]

const savedEnv = {
    nextPublicAppUrl: env.NEXT_PUBLIC_APP_URL,
    appUrl: env.APP_URL,
}

function loadConfig(nextPublicAppUrl?: string) {
    delete env.NEXT_PUBLIC_APP_URL
    delete env.APP_URL
    if (nextPublicAppUrl) {
        env.NEXT_PUBLIC_APP_URL = nextPublicAppUrl
    }
    nodeRequire.cache = {}
    return nodeRequire(configPath) as {
        siteUrl: string
        exclude: string[]
        robotsTxtOptions: {
            policies: { allow?: string; disallow?: string[] }[]
        }
    }
}

afterEach(() => {
    if (savedEnv.nextPublicAppUrl === undefined) {
        delete env.NEXT_PUBLIC_APP_URL
    } else {
        env.NEXT_PUBLIC_APP_URL = savedEnv.nextPublicAppUrl
    }
    if (savedEnv.appUrl === undefined) {
        delete env.APP_URL
    } else {
        env.APP_URL = savedEnv.appUrl
    }
    vi.restoreAllMocks()
})

describe('next-sitemap config', () => {
    it('uses the deployment URL when NEXT_PUBLIC_APP_URL is set', () => {
        expect(loadConfig('https://console.example.org').siteUrl).toBe(
            'https://console.example.org'
        )
    })

    it('never falls back to localhost when the env is missing', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { siteUrl } = loadConfig()
        expect(siteUrl).not.toContain('localhost')
        expect(new URL(siteUrl).protocol).toBe('https:')
    })

    it('keeps private console routes out of the sitemap', () => {
        const { exclude } = loadConfig('https://console.example.org')
        for (const route of PRIVATE_ROUTES) {
            expect(exclude).toContain(`${route}*`)
        }
    })

    it('allows the landing and disallows private routes in robots.txt', () => {
        const [policy] = loadConfig('https://console.example.org')
            .robotsTxtOptions.policies
        expect(policy?.allow).toBe('/')
        for (const route of PRIVATE_ROUTES) {
            expect(policy?.disallow).toContain(route)
        }
    })
})
