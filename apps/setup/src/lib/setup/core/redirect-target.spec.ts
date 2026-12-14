import { describe, expect, it } from 'vitest'

import {
    postSetupBoardUrl,
    postSetupRedirect,
    withOnboardingGuide,
} from './redirect-target'

const at = (hostname: string, search = '') => ({
    hostname,
    protocol: 'http:',
    search,
})

describe('postSetupRedirect', () => {
    it('hops from the setup surface to the web surface', () => {
        expect(postSetupRedirect(at('setup.deployer.localhost'))).toBe(
            'http://web.deployer.localhost/'
        )
    })

    it('keeps a deployment prefix', () => {
        expect(postSetupRedirect(at('setup.acme.deployer.localhost'))).toBe(
            'http://web.acme.deployer.localhost/'
        )
    })

    it('stays relative when already on another surface', () => {
        expect(postSetupRedirect(at('web.deployer.localhost'))).toBe('/')
        expect(postSetupRedirect(at('mysetup.example.com'))).toBe('/')
    })

    it('carries a captured path, and refuses one that leaves the site', () => {
        expect(
            postSetupRedirect(
                at('setup.deployer.localhost', '?redirectTo=%2Fprojects')
            )
        ).toBe('http://web.deployer.localhost/projects')
        expect(
            postSetupRedirect(
                at('web.deployer.localhost', '?redirectTo=%2F%2Fevil.test')
            )
        ).toBe('/')
        expect(
            postSetupRedirect(
                at(
                    'web.deployer.localhost',
                    '?redirectTo=https%3A%2F%2Fevil.test'
                )
            )
        ).toBe('/')
        // Browsers treat `\` as `/` in special URLs, so `/\evil.test` is
        // protocol-relative even though it starts with one slash.
        expect(
            postSetupRedirect(
                at('web.deployer.localhost', '?redirectTo=%2F%5Cevil.test')
            )
        ).toBe('/')
        expect(
            postSetupRedirect(
                at('setup.deployer.localhost', '?redirectTo=%2F%5Cevil.test')
            )
        ).toBe('http://web.deployer.localhost/')
    })

    it('appends the advisory guide intent to a dashboard destination', () => {
        expect(withOnboardingGuide('http://web.deployer.localhost')).toBe(
            'http://web.deployer.localhost/?onboarding=guide'
        )
        expect(withOnboardingGuide('/')).toBe('/?onboarding=guide')
        expect(withOnboardingGuide('/?tab=1#top')).toBe(
            '/?tab=1&onboarding=guide#top'
        )
        expect(withOnboardingGuide('https://web.example.com/?x=1')).toBe(
            'https://web.example.com/?x=1&onboarding=guide'
        )
        // Off-origin and non-http(s) input never forwards an attacker's URL.
        expect(withOnboardingGuide('//evil.test')).toBe('/?onboarding=guide')
        expect(withOnboardingGuide('javascript:alert(1)')).toBe(
            '/?onboarding=guide'
        )
        expect(withOnboardingGuide('not a url')).toBe('/?onboarding=guide')
    })

    it('reduces a dashboard destination to its board root', () => {
        expect(
            postSetupBoardUrl('http://web.deployer.localhost/?onboarding=guide')
        ).toBe('http://web.deployer.localhost/')
        expect(postSetupBoardUrl('/projects?tab=1')).toBe('/')
        expect(postSetupBoardUrl('javascript:alert(1)')).toBe('/')
    })

    it('keeps the query and hash of a same-origin captured path', () => {
        expect(
            postSetupRedirect(
                at(
                    'setup.deployer.localhost',
                    '?redirectTo=%2Fprojects%3Ftab%3D1%23top'
                )
            )
        ).toBe('http://web.deployer.localhost/projects?tab=1#top')
    })
})
