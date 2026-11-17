/**
 * Is the design-system gallery reachable on this deployment?
 *
 * Dev-gated: absent from any production runtime unless the operator opts in
 * with `NEXT_PUBLIC_DEV_GALLERY=true` (design QA on a staging build).
 *
 * Ceiling: the route module is still compiled into the production build; the
 * gate only makes it 404. Truly dropping it needs a `pageExtensions`/build-time
 * exclude in `next.config.ts`, which belongs to the release config, not here.
 */
export function galleryEnabled(
    env: Partial<
        Pick<NodeJS.ProcessEnv, 'NODE_ENV' | 'NEXT_PUBLIC_DEV_GALLERY'>
    > = process.env
): boolean {
    return (
        env.NODE_ENV !== 'production' ||
        env.NEXT_PUBLIC_DEV_GALLERY === 'true' ||
        env.NEXT_PUBLIC_DEV_GALLERY === '1'
    )
}
