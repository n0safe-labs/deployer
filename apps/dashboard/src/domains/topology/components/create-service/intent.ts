import { providerKind } from '@/domains/source/model'
import {
    ANY_SERVICE,
    serviceIntent,
    type Intent,
    type SourceKind,
} from '@/domains/tree/overview/readiness'

import type { ComponentDraft } from '../../create/create-draft'

/**
 * What the sheet is about to create, in the words readiness understands. Read from the component
 * drafts, so it follows every choice the person makes: the launch, a source switched to an image,
 * a port made public.
 *
 * The one thing a service reads from decides the source: any component from a git host makes it
 * `git`; otherwise any from a registry makes it `image` (private when the provider needs an
 * account); otherwise a template, otherwise nothing (a database from a preset image is an image
 * from a public registry, which needs nothing connected).
 */
export function intentOfDrafts(drafts: readonly ComponentDraft[]): Intent {
    const first = drafts[0]
    if (first === undefined) return ANY_SERVICE
    const families = drafts.map((draft) => providerKind(draft.source.provider))
    const source: SourceKind = families.some((entry) => entry.family === 'git')
        ? 'git'
        : families.some((entry) => entry.family === 'registry')
          ? 'image'
          : families.some((entry) => entry.family === 'template')
            ? 'template'
            : 'none'
    return serviceIntent({
        primitive: first.primitive,
        source,
        privateImage: families.some(
            (entry) => entry.family === 'registry' && entry.connectionRequired
        ),
        publicPorts: drafts.some((draft) =>
            draft.ports.some((port) => port.exposure === 'public')
        ),
        runner: drafts.some((draft) => draft.primitive === 'function')
            ? 'function'
            : 'container',
    })
}
