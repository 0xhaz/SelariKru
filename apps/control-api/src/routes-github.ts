import { handleGithubWebhook, openReviewablePr, PrNotAllowed } from '@selarikru/integrations-github';
import { ownerPrDescription } from '@selarikru/domain';
import { evaluate } from '@selarikru/policy';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { parseBody } from './routes-owner.ts';
import { agentOutputGuard } from './agent-output-guard.ts';
import { runUsageLines } from '@selarikru/workflow';
import type { FastifyInstance } from 'fastify';
import type { AppContext, GithubDeps } from './app.ts';
import { AppError } from './errors.ts';
import { requireRun } from './store.ts';

/**
 * GitHub routes. Neither can merge: the webhook only queues a hint, and the pull-request route opens a DRAFT PR. Merging is a human action on GitHub.
 *
 * - `POST /v1/webhooks/github` is authenticated by the HMAC signature over the raw request bytes, not a bearer token. It lives in an
 *   encapsulated scope whose parsers keep every body as a Buffer, so the signature covers exactly what GitHub sent.
 * - `POST /v1/runs/:id/pull-request` (owner, gated by the `create_draft_pr` policy) pushes the run's verified candidate and opens the draft PR. The repository comes from the
 *   project row; the request carries no target.
 */
const PullRequestBodySchema = z.object({
  body: z.string().max(20_000).optional(),
  /** Set when the description is a browser agent's (H5 fix round 4): the task and route record of that call, judged before anything is sent. */
  bodyFrom: z.object({ taskId: z.string().min(1).max(200), routeRecordId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) }).strict().optional(),
});

export function registerGithubRoutes(app: FastifyInstance, ctx: AppContext, github: GithubDeps): void {
  const secret = github.webhookSecret;
  if (secret) {
    void app.register(async (scope) => {
      const keep = (_req: unknown, body: Buffer, done: (e: Error | null, b?: Buffer) => void): void => done(null, body);
      scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, keep);
      scope.addContentTypeParser('*', { parseAs: 'buffer' }, keep);
      scope.post('/v1/webhooks/github', async (req, reply) => {
        const res = await handleGithubWebhook({ rawBody: req.body as Buffer, headers: req.headers }, { db: ctx.db, tenantId: ctx.config.tenantId, secret, now: ctx.now });
        return reply.code(res.status).send(res.body);
      });
    });
  }

  const pr = github.pullRequests;
  if (pr) {
    app.post('/v1/runs/:id/pull-request', { onRequest: [ctx.owner] }, async (req, reply) => {
      if (req.principal?.kind !== 'owner') throw new AppError(403, 'wrong_principal_type', 'owner credentials required');
      const run = await requireRun(ctx.db, ctx.config.tenantId, (req.params as { id: string }).id);
      // The owner's description (H5): untrusted text, redacted and capped, placed ahead of the recorded sections. Any other field is ignored: the target comes from the project.
      const parsed = parseBody(PullRequestBodySchema, req.body);
      if (parsed.bodyFrom && parsed.body) {
        // The agent call must be about a task of this run.
        const owns = await ctx.db.execute(sql`SELECT 1 FROM task_revisions WHERE tenant_id = ${ctx.config.tenantId} AND project_id = ${run.projectId} AND run_id = ${run.runId} AND task_id = ${parsed.bodyFrom.taskId} LIMIT 1`);
        if (owns.length === 0) throw new AppError(422, 'invalid_request', 'the description\'s call is not about a task of this run', { reason: 'body_from_other_run' });
      }
      if (parsed.bodyFrom && parsed.body) await agentOutputGuard(ctx.db, { tenantId: ctx.config.tenantId, projectId: run.projectId, taskId: parsed.bodyFrom.taskId }, parsed.bodyFrom.routeRecordId, 'prDescription');
      const description = ownerPrDescription(parsed.body);
      // Evaluated right before the push and PR creation. An absent policy denies.
      const gate = evaluate({ kind: 'create_draft_pr' }, ctx.policy);
      if (gate.decision !== 'allow') throw new AppError(403, 'policy_denied', 'policy does not allow opening a draft pull request', { reason: gate.reason, decision: gate.decision });
      try {
        const result = await openReviewablePr(
          { tenantId: run.tenantId, projectId: run.projectId, runId: run.runId, repoPath: pr.repoPath },
          { db: ctx.db, port: pr.port, now: ctx.now, description, loadRecord: (sha) => pr.loadRecord({ tenantId: run.tenantId, projectId: run.projectId, sha }), loadUsage: (runId) => runUsageLines(ctx.db, { tenantId: run.tenantId, projectId: run.projectId, runId }) },
        );
        return reply.code(200).send(result);
      } catch (e) {
        if (e instanceof PrNotAllowed) throw new AppError(409, 'pull_request_not_allowed', e.message, { reason: e.reason, ...e.detail });
        throw e;
      }
    });
  }
}
