DELETE FROM "run_settings" WHERE "field" IN ('route_policy', 'web_research');--> statement-breakpoint
ALTER TABLE "run_settings" DROP CONSTRAINT "run_settings_field";--> statement-breakpoint
ALTER TABLE "run_settings" ADD CONSTRAINT "run_settings_field" CHECK (field IN ('paused', 'budget_limit_usd', 'allowed_paths', 'cloud_eligible', 'auto_delegate', 'pm_display_name'));--> statement-breakpoint
DROP TABLE "task_settings";--> statement-breakpoint
DROP TABLE "client_reports";--> statement-breakpoint
DROP TABLE "accepted_proposals";--> statement-breakpoint
DROP TABLE "agent_contexts";--> statement-breakpoint
DROP TABLE "ai_checkpoints";