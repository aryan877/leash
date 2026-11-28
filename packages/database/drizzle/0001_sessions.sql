CREATE TABLE "leash_session" (
	"organization_id" text NOT NULL,
	"key" text NOT NULL,
	"agent_id" text NOT NULL,
	"session_id" text,
	"agent" jsonb NOT NULL,
	"host" text,
	"repo" text,
	"branch" text,
	"started_at" timestamp with time zone NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"last_action" text,
	"actions" integer DEFAULT 0 NOT NULL,
	"risky" integer DEFAULT 0 NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "leash_session_organization_id_key_pk" PRIMARY KEY("organization_id","key")
);
--> statement-breakpoint
CREATE TABLE "session_activity" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"session_key" text,
	"agent_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"action" jsonb,
	"prompt" text,
	"latency_ms" integer,
	"stop_on" boolean,
	"reason" text,
	"actor_user_id" text
);
--> statement-breakpoint
ALTER TABLE "leash_session" ADD CONSTRAINT "leash_session_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_activity" ADD CONSTRAINT "session_activity_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_activity" ADD CONSTRAINT "session_activity_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leash_session_org_activity_idx" ON "leash_session" USING btree ("organization_id","last_activity_at");--> statement-breakpoint
CREATE INDEX "leash_session_org_agent_idx" ON "leash_session" USING btree ("organization_id","agent_id");--> statement-breakpoint
CREATE INDEX "session_activity_org_session_idx" ON "session_activity" USING btree ("organization_id","session_key","at");--> statement-breakpoint
CREATE INDEX "session_activity_org_agent_idx" ON "session_activity" USING btree ("organization_id","agent_id","kind","at");