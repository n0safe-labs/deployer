ALTER TABLE "session" ADD COLUMN "impersonated_by" text;
--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "role" text;
--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "banned" boolean DEFAULT false;
--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_reason" text;
--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_expires" timestamp;
