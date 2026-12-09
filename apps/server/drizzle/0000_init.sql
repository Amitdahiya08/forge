CREATE TABLE `artefacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`course_slug` text NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`last_reviewed_at` text,
	`review_json` text
);
--> statement-breakpoint
CREATE TABLE `cards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source` text NOT NULL,
	`content_ref` text,
	`course_slug` text NOT NULL,
	`stage_slug` text NOT NULL,
	`front_md` text NOT NULL,
	`back_md` text NOT NULL,
	`type` text NOT NULL,
	`fsrs_state` text,
	`due_at` text,
	`suspended` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`chat_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`role` text NOT NULL,
	`content_json` text NOT NULL,
	`created_at` text NOT NULL,
	`usage_json` text
);
--> statement-breakpoint
CREATE TABLE `chats` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`course_slug` text NOT NULL,
	`stage_slug` text,
	`mode` text NOT NULL,
	`title` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `explain_backs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`course_slug` text NOT NULL,
	`stage_slug` text NOT NULL,
	`question` text NOT NULL,
	`answer_md` text,
	`grade_json` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lesson_progress` (
	`course_slug` text NOT NULL,
	`lesson_slug` text NOT NULL,
	`scroll_pct` real DEFAULT 0 NOT NULL,
	`completed_at` text,
	PRIMARY KEY(`course_slug`, `lesson_slug`)
);
--> statement-breakpoint
CREATE TABLE `mock_interviews` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`course_slug` text NOT NULL,
	`problem_slug` text NOT NULL,
	`chat_id` integer,
	`score_json` text,
	`finished_at` text
);
--> statement-breakpoint
CREATE TABLE `notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`course_slug` text NOT NULL,
	`stage_slug` text,
	`body_md` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`card_id` integer NOT NULL,
	`rating` integer NOT NULL,
	`reviewed_at` text NOT NULL,
	`elapsed_ms` integer
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`course_slug` text NOT NULL,
	`target_slug` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text NOT NULL,
	`result_json` text,
	`log_path` text,
	`git_sha` text
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`active_seconds` integer DEFAULT 0 NOT NULL,
	`course_slug` text
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stage_progress` (
	`course_slug` text NOT NULL,
	`stage_slug` text NOT NULL,
	`status` text NOT NULL,
	`first_started_at` text,
	`passed_at` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`hints_used` integer DEFAULT 0 NOT NULL,
	`dispute_note` text,
	PRIMARY KEY(`course_slug`, `stage_slug`)
);
