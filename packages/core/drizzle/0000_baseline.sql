CREATE TABLE "beats" (
	"id" text PRIMARY KEY NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"node_id" text NOT NULL,
	"kind" text NOT NULL,
	"audience" text DEFAULT 'reader' NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"reader_text" text,
	"note" text,
	"retire_display" text,
	"position" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cards" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"private_notes" text,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image" text,
	"hidden" boolean DEFAULT false NOT NULL,
	"culprit" boolean DEFAULT false NOT NULL,
	"canon_status" text DEFAULT 'current' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "changelog" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"change" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connection_beats" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"node_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"from_card_id" text NOT NULL,
	"to_card_id" text NOT NULL,
	"type" text DEFAULT 'related' NOT NULL,
	"label" text,
	"reader_should_infer" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facts" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"surface_text" text NOT NULL,
	"true_text" text,
	"tag" text DEFAULT 'true' NOT NULL,
	"position" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "layouts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"scope_node_id" text,
	"card_id" text NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"pin_style" text
);
--> statement-breakpoint
CREATE TABLE "nodes" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"parent_id" text,
	"kind" text NOT NULL,
	"position" double precision NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"track" text,
	"story_day" text,
	"word_target" integer,
	"turn" text,
	"hook" text,
	"warm_beat" text,
	"antagonist_felt" text,
	"meta" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"node_id" text NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reader_view" jsonb NOT NULL,
	"layout" jsonb NOT NULL,
	"image_path" text
);
--> statement-breakpoint
CREATE TABLE "suspicion" (
	"card_id" text NOT NULL,
	"node_id" text NOT NULL,
	"level" text NOT NULL,
	"note" text,
	CONSTRAINT "suspicion_card_id_node_id_pk" PRIMARY KEY("card_id","node_id")
);
--> statement-breakpoint
CREATE TABLE "timeline_event_cards" (
	"event_id" text NOT NULL,
	"card_id" text NOT NULL,
	CONSTRAINT "timeline_event_cards_event_id_card_id_pk" PRIMARY KEY("event_id","card_id")
);
--> statement-breakpoint
CREATE TABLE "timeline_events" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"position" double precision NOT NULL,
	"when_label" text NOT NULL,
	"public_version" text,
	"true_version" text
);
--> statement-breakpoint
ALTER TABLE "beats" ADD CONSTRAINT "beats_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "changelog" ADD CONSTRAINT "changelog_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_beats" ADD CONSTRAINT "connection_beats_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_beats" ADD CONSTRAINT "connection_beats_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_from_card_id_cards_id_fk" FOREIGN KEY ("from_card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_to_card_id_cards_id_fk" FOREIGN KEY ("to_card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_scope_node_id_nodes_id_fk" FOREIGN KEY ("scope_node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "layouts" ADD CONSTRAINT "layouts_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_parent_id_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspicion" ADD CONSTRAINT "suspicion_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suspicion" ADD CONSTRAINT "suspicion_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_event_cards" ADD CONSTRAINT "timeline_event_cards_event_id_timeline_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."timeline_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_event_cards" ADD CONSTRAINT "timeline_event_cards_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "beats_node_idx" ON "beats" USING btree ("node_id","position");--> statement-breakpoint
CREATE INDEX "beats_target_idx" ON "beats" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "cards_project_type_idx" ON "cards" USING btree ("project_id","type");--> statement-breakpoint
CREATE INDEX "changelog_entity_idx" ON "changelog" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "connection_beats_idx" ON "connection_beats" USING btree ("connection_id","node_id");--> statement-breakpoint
CREATE INDEX "connections_cards_idx" ON "connections" USING btree ("from_card_id","to_card_id");--> statement-breakpoint
CREATE INDEX "facts_card_idx" ON "facts" USING btree ("card_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "layouts_overview_uq" ON "layouts" USING btree ("card_id") WHERE "layouts"."scope_node_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "layouts_chapter_uq" ON "layouts" USING btree ("scope_node_id","card_id") WHERE "layouts"."scope_node_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "nodes_tree_idx" ON "nodes" USING btree ("project_id","parent_id","position");