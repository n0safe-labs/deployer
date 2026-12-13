import { describe, expect, it } from 'vitest'

import { postSetupRedirect } from './redirect-target'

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
