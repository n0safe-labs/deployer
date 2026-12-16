/**
 * Pure validation for a whole group tree.
 *
 * The parent chain is walked iteratively with a seen set per chain and depths are
 * memoized across nodes, so a malformed stored tree cannot overflow the stack and
 * a long valid tree is walked once. The caller maps `ok: false` onto its typed
 * `GroupInvalid` refusal.
 */

export const MAX_GROUP_DEPTH = 8

export type GroupTreeInputNode = {
    readonly id: string
    readonly parentId: string | null
}

export type GroupTreeValidationResult =
    | {
          readonly ok: true
          readonly depths: ReadonlyMap<string, number>
      }
    | {
          readonly ok: false
          readonly code: 'missing_parent' | 'cycle' | 'too_deep'
          readonly reason: string
      }

export function validateGroupTree(
    nodes: readonly GroupTreeInputNode[],
    maxDepth: number = MAX_GROUP_DEPTH
): GroupTreeValidationResult {
    const byId = new Map(nodes.map((node) => [node.id, node] as const))
    const depths = new Map<string, number>()

    for (const node of nodes) {
        if (depths.has(node.id)) continue

        const chain: string[] = []
        const seen = new Set<string>()
        let current: GroupTreeInputNode = node
        let parentDepth: number

        for (;;) {
            const known = depths.get(current.id)
            if (known !== undefined) {
                parentDepth = known
                break
            }
            if (seen.has(current.id)) {
                return {
                    ok: false,
                    code: 'cycle',
                    reason: 'A group cannot contain itself or form a cycle.',
                }
            }
            seen.add(current.id)
            chain.push(current.id)
            if (current.parentId === null) {
                parentDepth = 0
                break
            }
            const parent = byId.get(current.parentId)
            if (parent === undefined) {
                return {
                    ok: false,
                    code: 'missing_parent',
                    reason: 'A group points at a parent that is not in the tree.',
                }
            }
            current = parent
        }

        let depth = parentDepth
        for (let index = chain.length - 1; index >= 0; index -= 1) {
            depth += 1
            if (depth > maxDepth) {
                return {
                    ok: false,
                    code: 'too_deep',
                    reason: `The tree can be ${String(maxDepth)} levels deep at most.`,
                }
            }
            const id = chain[index]
            if (id !== undefined) depths.set(id, depth)
        }
    }

    return { ok: true, depths }
}
