import type { LinkComponent } from './types'

/** What `link` falls back to when the app does not pass one: a plain anchor. */
export const DefaultLink: LinkComponent = (props) => <a {...props} />
