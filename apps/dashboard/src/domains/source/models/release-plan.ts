import { imageRefOf, needsBuild, providerKind, type SourceDecl } from '../model'

import type { ComponentDecl, Primitive } from '../../topology/core/types'

/**
 * What one release does to a service that holds several components, in the order it does it.
 *
 * A release of a stack is not one deploy: a migration runs first and can stop everything, data
 * stores are touched only when their image changes, then workers, then the apps people reach.
 * Showing that order before the button is pressed is the point: "Start release" on a composite
 * service otherwise hides what it is about to restart.
 */

export type StepAction =
    'run-first' | 'build' | 'pull' | 'leave' | 'schedule' | 'follow'

export interface ReleaseStep {
    componentId: string
    name: string
    primitive: Primitive
    action: StepAction
    text: string
}

const RANK: Record<Primitive, number> = {
    job: 0,
    database: 1,
    cache: 1,
    queue: 1,
    'object-storage': 1,
    search: 1,
    tool: 2,
    worker: 3,
    cron: 4,
    function: 5,
    api: 6,
    webapp: 7,
    'static-site': 7,
    gateway: 8,
    proxy: 8,
}

function stepFor(
    component: ComponentDecl
): Pick<ReleaseStep, 'action' | 'text'> {
    const source: SourceDecl | undefined = component.source
    if (component.primitive === 'cron')
        return {
            action: 'schedule',
            text: 'Updates the schedule and the command. It runs next when it is due.',
        }
    if (component.primitive === 'job') {
        return component.config?.trigger === 'manual'
            ? {
                  action: 'leave',
                  text: 'Not run by a deployment. Start it yourself when you need it.',
              }
            : {
                  action: 'run-first',
                  text: 'Runs before the others. If it fails, the deployment stops and nothing else changes.',
              }
    }
    if (source === undefined)
        return {
            action: 'build',
            text: 'Deploys from the source saved on the component.',
        }
    const stateful = component.placement.mode === 'stateful'
    const kind = providerKind(source.provider)
    if (kind.family === 'platform')
        return {
            action: 'follow',
            text: 'Follows the service it runs the image of; it changes when that one deploys.',
        }
    if (kind.family === 'registry') {
        const image = imageRefOf(source) ?? ''
        const floating =
            source.refType === 'pattern' ||
            (source.refType === 'version' && source.ref === 'latest')
        if (!floating)
            return {
                action: 'leave',
                text: `Left as it is: pinned to ${source.ref}. Change the tag to update it.`,
            }
        return {
            action: 'pull',
            text: `Pulls the newest ${image}${stateful ? ' and restarts it. Its data stays on its volume.' : ' and replaces the running copies.'}`,
        }
    }
    const pinned = source.refType === 'commit' || source.refType === 'tag'
    const builder = needsBuild(source)
        ? ` with ${source.provider === 'upload' ? 'the uploaded files' : 'the builder'}`
        : ''
    return {
        action: 'build',
        text: pinned
            ? `Builds ${source.ref} (pinned)${builder} and replaces the running copies.`
            : `Builds the latest commit of ${source.ref}${builder} and replaces the running copies.`,
    }
}

export function releasePlan(
    components: readonly ComponentDecl[]
): ReleaseStep[] {
    return components
        .map((component, index) => ({ component, index }))
        .sort(
            (a, b) =>
                RANK[a.component.primitive] - RANK[b.component.primitive] ||
                a.index - b.index
        )
        .map(({ component }) => ({
            componentId: component.id,
            name: component.name,
            primitive: component.primitive,
            ...stepFor(component),
        }))
}
