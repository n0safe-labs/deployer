import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

function chartRoot(): string {
    let current = process.cwd()
    for (let depth = 0; depth < 12; depth++) {
        const candidate = path.join(
            current,
            'infra/kubernetes/helm/deployer-runtime'
        )
        if (existsSync(candidate)) return candidate
        const parent = path.dirname(current)
        if (parent === current) break
        current = parent
    }
    throw new Error('infra/kubernetes/helm/deployer-runtime not found')
}

const root = chartRoot()
const read = (relative: string) =>
    readFileSync(path.join(root, relative), 'utf8')
const valuesForTest = () => read('values.yaml')

describe('deployer-runtime Helm chart (static template checks)', () => {
    // Helm binary is not available in this environment; these are honest
    // structural/static checks, not a claimed `helm lint`/`helm template` run.
    it('ships Chart.yaml and values.yaml with the runtime socket door contract', () => {
        expect(read('Chart.yaml')).toContain('name: deployer-runtime')
        expect(read('Chart.yaml')).toContain('apiVersion: v2')
        const values = read('values.yaml')
        expect(values).toContain(
            'socketPath: /run/deployer-runtime/runtime.sock'
        )
        expect(values).toContain('tokenPath: /run/deployer-runtime-token/token')
        const runtimeBlock = values.slice(
            values.indexOf('runtime:'),
            values.indexOf('deployment:')
        )
        expect(runtimeBlock).toContain('enabled: false')
        expect(values).toContain('volumeName: deployer-node-runtime')
        expect(values).toContain('uid: 1001')
        expect(values).toContain('gid: 1001')
        expect(values).toContain('readOnlyRootFilesystem: true')
        expect(values).toContain('allowPrivilegeEscalation: false')
        expect(values).toContain('seccompProfile:')
        expect(values).toContain('type: RuntimeDefault')
        expect(values).toContain('- ALL')
    })

    it('renders ServiceAccount, Role, RoleBinding, ConfigMap, Deployment, DaemonSet, NetworkPolicy and PDB templates', () => {
        expect(read('templates/serviceaccount.yaml')).toContain(
            'kind: ServiceAccount'
        )
        const rbac = read('templates/rbac.yaml')
        expect(rbac).toContain('kind: Role')
        expect(rbac).toContain('kind: RoleBinding')
        expect(rbac).toContain('persistentvolumeclaims')
        const config = read('templates/configmap.yaml')
        expect(config).toContain('kind: ConfigMap')
        expect(config).toContain('NODE_AGENT_RUNTIME_ENABLED')
        expect(config).toContain('.Values.runtime.enabled')
        expect(config).toContain('NODE_AGENT_RUNTIME_SOCKET')
        expect(config).toContain('NODE_AGENT_RUNTIME_TOKEN_PATH')
        expect(config).toContain('.Values.runtime.tokenPath')
        expect(config).toContain('KUBERNETES_RUNTIME_DOOR_HOST_PATH')
        expect(config).toContain('NODE_AGENT_SOCKET_UID')
        expect(config).toContain('NODE_AGENT_SOCKET_GID')
        const deployment = read('templates/deployment.yaml')
        expect(deployment).toContain('kind: Deployment')
        expect(deployment).toContain('hostPath:')
        expect(deployment).toContain('/run/deployer-runtime')
        expect(deployment).toContain('runAsNonRoot:')
        expect(deployment).toContain('readOnlyRootFilesystem:')
        expect(deployment).toContain('allowPrivilegeEscalation:')
        expect(deployment).toContain('seccompProfile:')
        expect(valuesForTest()).toContain('ephemeral-storage')
        const daemon = read('templates/daemonset.yaml')
        expect(daemon).toContain('kind: DaemonSet')
        expect(daemon).toContain('hostPath:')
        expect(daemon).toContain('capabilities:')
        expect(daemon).toContain('drop:')
        expect(daemon).toContain('readOnlyRootFilesystem:')
        expect(read('templates/networkpolicy.yaml')).toContain(
            'kind: NetworkPolicy'
        )
        expect(read('templates/pdb.yaml')).toContain(
            'kind: PodDisruptionBudget'
        )
        expect(read('templates/_helpers.tpl')).toContain(
            'deployer-runtime.name'
        )
    })

    it('shares the same uid/gid/securityContext values across templates', () => {
        const values = read('values.yaml')
        const deployment = read('templates/deployment.yaml')
        expect(values).toContain('uid: 1001')
        expect(deployment).toContain('.Values.runtime.uid')
        expect(deployment).toContain('.Values.runtime.gid')
        expect(deployment).toContain(
            '.Values.securityContext.capabilities.drop'
        )
    })
})
