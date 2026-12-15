import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DEFAULT_TLS_POLICY } from './tls-policy'
import {
    ACME_CA_DIRECTORIES,
    DEFAULT_ACME_SETTINGS,
    TlsSettingsService,
    validateAcmeSettings,
    type AcmeSettings,
} from './tls-settings.service'

const validAcme = (overrides: Partial<AcmeSettings> = {}): AcmeSettings => ({
    ...DEFAULT_ACME_SETTINGS,
    email: 'ops@sebille.net',
    ...overrides,
})

describe('TLS settings defaults', () => {
    it('defaults to secure redirect and HSTS with editable ACME settings', () => {
        expect(DEFAULT_ACME_SETTINGS).toEqual({
            email: '',
            ca: 'letsencrypt',
            caDirectoryUrl: ACME_CA_DIRECTORIES.letsencrypt,
            challenge: 'http-01',
            dnsProviderId: null,
            autoRenewEnabled: true,
            renewBeforeDays: 30,
        })
        expect(DEFAULT_TLS_POLICY.minVersion).toBe('1.2')
        expect(DEFAULT_TLS_POLICY.httpsRedirect).toBe(true)
        expect(DEFAULT_TLS_POLICY.hsts.enabled).toBe(true)
    })
})

describe('validateAcmeSettings', () => {
    it('accepts usable http-01 and configured dns-01 settings', () => {
        expect(validateAcmeSettings(validAcme())).toBeNull()
        expect(
            validateAcmeSettings(
                validAcme({
                    challenge: 'dns-01',
                    dnsProviderId: 'provider-1',
                })
            )
        ).toBeNull()
        expect(
            validateAcmeSettings(
                validAcme({
                    ca: 'custom',
                    caDirectoryUrl: 'https://acme.internal/directory',
                })
            )
        ).toBeNull()
    })

    it('refuses unusable emails and non-HTTPS or non-usable CA directories', () => {
        expect(validateAcmeSettings(validAcme({ email: '' }))).toContain(
            'contact email'
        )
        expect(
            validateAcmeSettings(validAcme({ email: 'admin@example.com' }))
        ).toContain('contact email')
        expect(
            validateAcmeSettings(
                validAcme({
                    ca: 'zerossl',
                    caDirectoryUrl: 'http://acme.zerossl.com/v2/DV90',
                })
            )
        ).toContain('https://')
        expect(
            validateAcmeSettings(
                validAcme({ ca: 'custom', caDirectoryUrl: '' })
            )
        ).toContain('Custom ACME')
        expect(
            validateAcmeSettings(
                validAcme({
                    ca: 'bogus' as unknown as AcmeSettings['ca'],
                })
            )
        ).toContain('certificate authority')
    })

    it('requires a DNS provider for dns-01 and bounds the renewal lead time', () => {
        expect(
            validateAcmeSettings(validAcme({ challenge: 'dns-01' }))
        ).toContain('DNS-01')
        expect(
            validateAcmeSettings(
                validAcme({ challenge: 'dns-01', dnsProviderId: '  ' })
            )
        ).toContain('DNS-01')
        expect(
            validateAcmeSettings(validAcme({ renewBeforeDays: 0 }))
        ).toContain('1 and 90')
        expect(
            validateAcmeSettings(validAcme({ renewBeforeDays: 91 }))
        ).toContain('1 and 90')
        expect(
            validateAcmeSettings(
                validAcme({
                    autoRenewEnabled: 'yes' as unknown as boolean,
                })
            )
        ).toContain('true or false')
    })
})

describe('TlsSettingsService', () => {
    const emptyDatabase = {
        db: {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () => Promise.resolve([]),
                    }),
                }),
            }),
        },
    } as never

    it('reads the defaults when no settings row exists', async () => {
        const service = new TlsSettingsService.live(emptyDatabase)
        const view = await Effect.runPromise(service.read())
        expect(view.rowVersion).toBe(0)
        expect(view.updatedBy).toBeNull()
        expect(view.acmeAccountUrl).toBeNull()
        expect(view.policy).toEqual(DEFAULT_TLS_POLICY)
        expect(view.acme).toEqual(DEFAULT_ACME_SETTINGS)
        expect(Number.isNaN(Date.parse(view.updatedAt))).toBe(false)
    })

    it('refuses invalid settings before touching the database', async () => {
        // No database methods beyond `db`: validation must fail first.
        const service = new TlsSettingsService.live({} as never)
        const result = await Effect.runPromise(
            Effect.match(
                service.update(
                    {
                        policy: DEFAULT_TLS_POLICY,
                        acme: validAcme({ email: 'admin@example.com' }),
                        rowVersion: 0,
                    },
                    { userId: 'u1', label: 'Operator' }
                ),
                { onFailure: (error) => error, onSuccess: () => null }
            )
        )
        expect(result?.publicMessage()).toContain('contact email')

        const invalidPolicy = await Effect.runPromise(
            Effect.match(
                service.update(
                    {
                        policy: {
                            ...DEFAULT_TLS_POLICY,
                            minVersion: '1.1' as '1.2',
                        },
                        acme: validAcme(),
                        rowVersion: 0,
                    },
                    { userId: null, label: 'System' }
                ),
                { onFailure: (error) => error, onSuccess: () => null }
            )
        )
        expect(invalidPolicy?.publicMessage()).toContain('minimum version')
    })
})
