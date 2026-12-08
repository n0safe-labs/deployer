import type { ReleaseApproval } from '@deployer/bff-contracts'
import { Time } from '@deployer/ui/dashboard'

import { approvalVoteLabel, approvalVoteName } from '@/domains/releases/models'

/**
 * Every decision recorded on an approval, in the order the contract returns it
 * (oldest first). A vote is its person, its word and its time; the comment sits
 * under the vote it belongs to. The decision is a word, not a colour.
 */
export function ApprovalVotes({
    votes,
    viewerId,
}: {
    votes: ReleaseApproval['votes']
    viewerId: string | null
}) {
    return (
        <ul className="divide-border divide-y rounded-lg border">
            {votes.map((vote) => (
                <li
                    key={`${vote.userId}:${vote.decidedAt}`}
                    className="px-3 py-2 text-sm"
                >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <span className="font-medium">
                            {approvalVoteName(vote, viewerId)}
                        </span>
                        <span className="flex items-baseline gap-3">
                            <span>{approvalVoteLabel(vote.decision)}</span>
                            <Time
                                value={vote.decidedAt}
                                className="text-muted-foreground"
                            />
                        </span>
                    </div>
                    {vote.comment === null ||
                    vote.comment.trim() === '' ? null : (
                        <p className="text-muted-foreground mt-1">
                            {vote.comment}
                        </p>
                    )}
                </li>
            ))}
        </ul>
    )
}
