-- One membership row per (project, user).
--
-- Two concurrent `inviteCollaborator` calls used to pass the read-then-insert check together and
-- create two rows for the same person: two grants, two "collaborator invited" events, and a
-- `findCollaboratorByUserAndProject` that silently answered whichever row came first. The unique
-- index is what makes the second insert conflict in the database instead of in a race window.
--
-- Existing duplicates are collapsed to the OLDEST row (the original invite) before the index is
-- created, so this migration is safe on a database that already has them.
DELETE FROM "project_collaborators"
WHERE "id" IN (
	SELECT "id" FROM (
		SELECT
			"id",
			row_number() OVER (
				PARTITION BY "project_id", "user_id"
				ORDER BY "created_at", "id"
			) AS "duplicate_rank"
		FROM "project_collaborators"
	) AS "ranked"
	WHERE "duplicate_rank" > 1
);
--> statement-breakpoint

CREATE UNIQUE INDEX "project_collaborators_project_user_uniq" ON "project_collaborators" USING btree ("project_id","user_id");
--> statement-breakpoint

CREATE INDEX "project_collaborators_user_idx" ON "project_collaborators" USING btree ("user_id");
