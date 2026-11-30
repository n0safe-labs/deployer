import type { AnchorHTMLAttributes, ComponentType } from 'react'

/**
 * The shape of a link component the app hands to the design system.
 *
 * The package never imports `next/*`: components that render navigation take a `link` prop of
 * this type (default: a plain `<a>`), and components that wrap a single element take `asChild`
 * so the app passes its own `<Link>` as the child.
 */
export type LinkComponent = ComponentType<
    AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
>

/** The four states a thing can be in. One word and one shape each: see `StatusMark`. */
export type Tone = 'live' | 'motion' | 'fault' | 'idle'

/** Used by alerts and banners. */
export type AlertTone = 'info' | 'warn' | 'danger'
