/**
 * Container path helpers. The runtime resolves a path inside the container, and returns the
 * normalised one; the screen only joins names and builds breadcrumbs.
 */

export function joinContainerPath(dir: string, name: string): string {
    return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`
}

export function containerPathCrumbs(
    path: string
): { label: string; path: string }[] {
    const normal = path === '' || path === '/' ? '/' : path.replace(/\/+$/, '')
    if (normal === '/') {
        return [{ label: '/', path: '/' }]
    }
    const segments = normal.split('/').filter((segment) => segment !== '')
    const crumbs = [{ label: '/', path: '/' }]
    let current = ''
    for (const segment of segments) {
        current = `${current}/${segment}`
        crumbs.push({ label: segment, path: current })
    }
    return crumbs
}
