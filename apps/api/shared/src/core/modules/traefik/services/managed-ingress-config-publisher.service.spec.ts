import { mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import type { EnvService } from '../../../../config/env/env.module'
import {
    MANAGED_CONFIG_FILE,
    ManagedIngressConfigPublisher,
    type ManagedIngressConfigPublisherShape,
} from './managed-ingress-config-publisher.service'

import type { TraefikIngressConfigServiceShape } from './traefik-ingress-config.service'

const config = {
    buildDynamicConfig: () =>
        Effect.succeed({
            http: {
                routers: { 'platform-api-local': { rule: 'Host(`api.local`)' } },
                services: {},
            },
        }),
} as unknown as TraefikIngressConfigServiceShape

const envOf = (values: Record<string, string>) =>
    ({ get: (key: string) => values[key] }) as unknown as EnvService

/** The fake config yields nothing, so the requirement channel is only a type. */
const publish = (
    service: ManagedIngressConfigPublisherShape
): Promise<boolean> =>
    Effect.runPromise(
        service.publish() as unknown as Effect.Effect<boolean>
    )

describe('ManagedIngressConfigPublisher', () => {
    it('writes the same dynamic config the HTTP endpoint serves', async () => {
        const dir = await mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'lanes-'))
        const service = new ManagedIngressConfigPublisher.live(
            envOf({
                MANAGED_TRAEFIK_ENABLED: 'true',
                TRAEFIK_CONFIG_BASE_PATH: dir,
            }),
            config
        )

        await expect(publish(service)).resolves.toBe(true)

        const written = parse(
            await readFile(join(dir, MANAGED_CONFIG_FILE), 'utf8')
        ) as { http: { routers: Record<string, unknown> } }
        expect(Object.keys(written.http.routers)).toEqual([
            'platform-api-local',
        ])
    })

    it('does nothing when the deployment owns Traefik (swarm polls the endpoint)', async () => {
        const dir = await mkdtemp(join(process.env.TMPDIR ?? '/tmp', 'lanes-'))
        const service = new ManagedIngressConfigPublisher.live(
            envOf({
                MANAGED_TRAEFIK_ENABLED: 'false',
                TRAEFIK_CONFIG_BASE_PATH: dir,
            }),
            config
        )

        await expect(publish(service)).resolves.toBe(false)
    })

    it('does nothing when the config volume is not mounted here', async () => {
        const service = new ManagedIngressConfigPublisher.live(
            envOf({
                MANAGED_TRAEFIK_ENABLED: 'true',
                TRAEFIK_CONFIG_BASE_PATH: '/definitely/not/a/mounted/volume',
            }),
            config
        )

        await expect(publish(service)).resolves.toBe(false)
    })
})
