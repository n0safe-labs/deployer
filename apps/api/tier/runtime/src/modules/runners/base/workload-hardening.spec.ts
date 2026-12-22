import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import { resolveRuntimeSocketOwnership } from './runtime-socket-ownership'
import {
    assertHardeningExpressible,
    buildKubernetesNetworkPolicy,
    buildKubernetesPodDisruptionBudget,
    buildWorkloadHardening,
    dockerHardeningHostConfig,
    failedPrecondition,
    hardeningUnsupported,
    kubernetesHardening,
    nomadHardeningFields,
    swarmHardeningSpec,
    WorkloadPreconditionFailed,
} from './workload-hardening'

describe('workload hardening spec', () => {
    it('builds a non-root hardened spec by default', () => {
        const spec = buildWorkloadHardening()
        expect(spec).toMatchObject({
            uid: 1001,
            gid: 1001,
            readOnlyRootfs: true,
            capabilitiesDrop: ['ALL'],
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            pidsLimit: 256,
            memoryLimitBytes: 512 * 1024 * 1024,
            nanoCpus: 1_000_000_000,
            storageLimitBytes: 10 * 1024 * 1024 * 1024,
            log: { driver: 'json-file', maxSize: '10m', maxFile: 5 },
        })
        expect(spec.tmpfs).toEqual([
            { target: '/tmp', sizeBytes: 64 * 1024 * 1024, mode: 0o1777 },
        ])
    })

    it('refuses root ownership unless explicitly allowed', () => {
        expect(() => buildWorkloadHardening({ uid: 0, gid: 1001 })).toThrow(
            WorkloadPreconditionFailed
        )
        const allowed = buildWorkloadHardening({
            uid: 0,
            gid: 0,
            allowRoot: true,
        })
        expect(allowed.uid).toBe(0)
    })

    it('refuses invalid ids/bounds with a typed FAILED_PRECONDITION', () => {
        for (const options of [
            { uid: -1 },
            { gid: 2_147_483_648 },
            { pidsLimit: 0 },
            { memoryLimitBytes: -5 },
            { logMaxSize: 'large' },
            { tmpfs: [{ target: 'relative', sizeBytes: 1, mode: 0o1777 }] },
        ]) {
            try {
                buildWorkloadHardening(options)
                throw new Error('expected refusal')
            } catch (error) {
                expect(error).toBeInstanceOf(WorkloadPreconditionFailed)
                expect(error).toBeInstanceOf(RuntimeInvalid)
                expect((error as WorkloadPreconditionFailed).code).toBe(
                    'FAILED_PRECONDITION'
                )
            }
        }
    })

    it('maps Docker HostConfig fields including no-new-privileges and bounded logs', () => {
        const host = dockerHardeningHostConfig(
            buildWorkloadHardening({ uid: 1000, gid: 2000 })
        )
        expect(host).toMatchObject({
            User: '1000:2000',
            CapDrop: ['ALL'],
            SecurityOpt: ['no-new-privileges:true'],
            ReadonlyRootfs: true,
            PidsLimit: 256,
            Memory: 512 * 1024 * 1024,
            MemorySwap: 512 * 1024 * 1024,
            NanoCpus: 1_000_000_000,
            LogConfig: {
                Type: 'json-file',
                Config: { 'max-size': '10m', 'max-file': '5' },
            },
            StorageOpt: { size: '10g' },
        })
        expect(host.Tmpfs?.['/tmp']).toContain('size=64m')
        expect(host.Tmpfs?.['/tmp']).toContain('mode=1777')
    })

    it('maps Swarm supported fields and reports its unsupported hardening fields', () => {
        const application = swarmHardeningSpec(buildWorkloadHardening(), {
            socketGroups: [1001],
        })
        expect(application.fields).toMatchObject({
            user: '1001:1001',
            readOnlyRootfs: true,
            capabilitiesDrop: ['ALL'],
            groups: ['1001'],
        })
        expect(application.unsupported).toEqual(
            expect.arrayContaining([
                'no-new-privileges',
                'tmpfs',
                'bounded-log-config',
            ])
        )
        expect(() => {
            assertHardeningExpressible('swarm', buildWorkloadHardening(), {
                requireAll: true,
            })
        }).toThrow(/FAILED_PRECONDITION/)
        expect(() => {
            assertHardeningExpressible('swarm', buildWorkloadHardening())
        }).not.toThrow()
    })

    it('maps Kubernetes securityContext, resources, tmpfs and network templates', () => {
        const spec = buildWorkloadHardening()
        const k8s = kubernetesHardening(spec)
        expect(k8s.podSecurityContext).toMatchObject({
            runAsNonRoot: true,
            runAsUser: 1001,
            runAsGroup: 1001,
            fsGroup: 1001,
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(k8s.containerSecurityContext).toMatchObject({
            runAsNonRoot: true,
            runAsUser: 1001,
            runAsGroup: 1001,
            allowPrivilegeEscalation: false,
            readOnlyRootFilesystem: true,
            capabilities: { drop: ['ALL'] },
            seccompProfile: { type: 'RuntimeDefault' },
        })
        expect(k8s.resources).toEqual({
            requests: { 'ephemeral-storage': '10Gi' },
            limits: { 'ephemeral-storage': '10Gi' },
        })
        expect(k8s.tmpfsVolumes).toEqual([
            { name: 'deployer-tmp-0', mountPath: '/tmp' },
        ])
        const policy = buildKubernetesNetworkPolicy({
            name: 'web',
            namespace: 'workloads',
            labels: { app: 'web' },
            selector: { app: 'web' },
            port: 3000,
        })
        expect(policy).toMatchObject({
            kind: 'NetworkPolicy',
            spec: {
                policyTypes: ['Ingress', 'Egress'],
                ingress: [{ ports: [{ protocol: 'TCP', port: 3000 }] }],
            },
        })
        expect(
            buildKubernetesPodDisruptionBudget({
                name: 'web',
                namespace: 'workloads',
                labels: {},
                selector: { app: 'web' },
                minAvailable: 1,
            })
        ).toMatchObject({
            kind: 'PodDisruptionBudget',
            spec: {
                minAvailable: 1,
                selector: { matchLabels: { app: 'web' } },
            },
        })
    })

    it('maps Nomad docker config and bounded task logs', () => {
        const fields = nomadHardeningFields(buildWorkloadHardening())
        expect(fields.dockerConfig).toEqual({
            user: '1001:1001',
            readonly_rootfs: true,
            cap_drop: ['ALL'],
            security_opt: ['no-new-privileges:true'],
            pids_limit: 256,
        })
        expect(fields.logConfig).toEqual({ MaxFiles: 5, MaxFileSize: 10 })
        expect(hardeningUnsupported('nomad', buildWorkloadHardening())).toEqual(
            expect.arrayContaining(['tmpfs'])
        )
        expect(failedPrecondition('missing dependency').reason).toMatch(
            /^FAILED_PRECONDITION: missing dependency/
        )
    })

    it('computes non-root socket ownership with 0660/0400 defaults and refuses root/partial config', () => {
        expect(resolveRuntimeSocketOwnership({})).toEqual({
            uid: 1001,
            gid: 1001,
            socketMode: 0o660,
            tokenPath: '/run/deployer-runtime-token/token',
            tokenMode: 0o400,
        })
        expect(
            resolveRuntimeSocketOwnership({
                uid: '1000',
                gid: '2000',
                tokenPath: '/run/deployer-runtime-token/token-a',
            })
        ).toMatchObject({ uid: 1000, gid: 2000 })
        expect(() =>
            resolveRuntimeSocketOwnership({
                tokenPath: '/run/deployer-runtime/token',
            })
        ).toThrow(/dedicated runtime token directory/)
        expect(() => resolveRuntimeSocketOwnership({ uid: '1000' })).toThrow(
            /configured together/
        )
        expect(() =>
            resolveRuntimeSocketOwnership({ uid: '0', gid: '0' })
        ).toThrow(/cannot be reached by a non-root workload/)
        expect(() =>
            resolveRuntimeSocketOwnership({
                socketMode: 0o644,
            })
        ).toThrow(/0660/)
        expect(() =>
            resolveRuntimeSocketOwnership({
                tokenMode: 0o644,
            })
        ).toThrow(/0400/)
    })
})
