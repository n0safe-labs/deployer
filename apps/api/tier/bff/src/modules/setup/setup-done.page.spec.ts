import { describe, expect, it } from 'vitest'

import {
    DEFAULT_DASHBOARD_URL,
    escapeHtml,
    renderSetupDonePage,
    resolveDashboardUrl,
} from './setup-done.page'

describe('resolveDashboardUrl', () => {
    it('falls back to the dev hostname when unset or blank', () => {
        expect(resolveDashboardUrl(undefined)).toBe(DEFAULT_DASHBOARD_URL)
        expect(resolveDashboardUrl('  ')).toBe(DEFAULT_DASHBOARD_URL)
    })

    it('keeps an http(s) address', () => {
        expect(resolveDashboardUrl('https://dash.example.com')).toBe(
            'https://dash.example.com/'
        )
    })

    it('refuses a scheme that could execute script', () => {
        expect(resolveDashboardUrl('javascript:alert(1)')).toBe(
            DEFAULT_DASHBOARD_URL
        )
        expect(resolveDashboardUrl('not a url')).toBe(DEFAULT_DASHBOARD_URL)
    })
})

describe('renderSetupDonePage', () => {
    it('links to the dashboard and escapes the address', () => {
        const html = renderSetupDonePage('http://a.test/?x="1"&y=<2>')
        expect(html).toContain('<h1>This node is configured</h1>')
        expect(html).toContain(
            'href="http://a.test/?x=&quot;1&quot;&amp;y=&lt;2&gt;"'
        )
        expect(html).not.toContain('<2>')
    })

    it('escapes every html-significant character', () => {
        expect(escapeHtml(`<a href="x">&'`)).toBe(
            '&lt;a href=&quot;x&quot;&gt;&amp;&#39;'
        )
    })
})
