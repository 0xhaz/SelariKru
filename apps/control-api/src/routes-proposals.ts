import { schema } from '@selarikru/persistence';
import { evaluate } from '@selarikru/policy';
import { redactSecrets } from '@selarikru/protocol';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from './app.ts';
import { AppError } from './errors.ts';
import { proposalContentSha256, reviewPlanProposal, toPlanReviewAppError, ProjectPlanConfigSchema, type VerifiedGrant } from './proposals.ts';
import { derivePmPlanSpecs, pmPlanHash } from './pm-plan.ts';
import { agentOutputGuard } from './agent-output-guard.ts';
import { onboardingPlanSettings } from './routes-onboarding.ts';
import { parseBody } from './routes-owner.ts';
import { newId, requireProject, requireRun } from './store.ts';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const Sha = z.string().regex(/^[0-9a-f]{64}$/);

const ReviewBodySchema = z
  .object({
    envelope: z.object({ operation: z.string().max(40), status: z.string().max(40), data: z.unknown() }).strict(),
    acknowledgedIssuePaths: z.array(z.string().max(200)).max(100).optional(),
    /** H11 fix round 3: a Project Manager plan names the pmPlan call that produced it (its task and route record). */
    agentProposal: z.object({ taskId: z.string().min(1).max(200), routeRecordId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) }).strict().optional(),
    /** Present when the content derives from a restricted source: the draft and the grant the owner obtained. */
    restricted: z.object({ draftId: z.string().regex(SAFE_ID), grantId: z.string().regex(SAFE_ID) }).strict().optional(),
  })
  .strict();

/** Identifiers, hash, labels and reason only. Draft text is never sent to the server. */
const ReclassifyBodySchema = z
  .object({
    draftId: z.string().regex(SAFE_ID),
    contentSha256: Sha,
    sourceClassification: z.enum(['restricted', 'secret']),
    targetClassification: z.enum(['public', 'internal']),
    reason: z.string().trim().min(1).max(500),
    /** Optional. When set, the grant is usable only on this run. */
    runId: z.string().regex(SAFE_ID).optional(),
  })
  .strict();

const ownerOf = (req: FastifyRequest): string => {
  if (req.principal?.kind !== 'owner') throw new AppError(403, 'wrong_principal_type', 'owner credentials required');
  return req.principal.uid;
};
const idParam = (req: FastifyRequest): string => (req.params as { id: string }).id;
const context = (draftId: string, sha: string) => `reclassify:${draftId}:${sha}`;

const toAppError = toPlanReviewAppError;

export function registerProposalRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config, now } = ctx;
  const auth = { onRequest: [ctx.owner] };

  // Non-mutating: re-validates a browser proposal with server configuration and returns TaskSpec candidates. Acceptance is
  // a separate POST of those candidates to the plan-revision route by the owner.
  app.post('/v1/runs/:id/proposals/review', auth, async (req, reply) => {
    ownerOf(req);
    const body = parseBody(ReviewBodySchema, req.body);
    const run = await requireRun(db, config.tenantId, idParam(req));
    const settings = ctx.planConfig?.(run.projectId) ?? await onboardingPlanSettings(db, config.tenantId, run.projectId, ctx.policy, config.caps.attemptTimeoutSeconds);
    const cfg = ProjectPlanConfigSchema.safeParse({ ...(settings ?? {}), tenantId: config.tenantId, projectId: run.projectId, runId: run.runId });
    if (!settings || !cfg.success) {
      throw new AppError(422, 'missing_server_config', 'project plan settings are missing or incomplete', cfg.success ? [] : cfg.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    }

    let grant: VerifiedGrant | undefined;
    if (body.restricted) {
      const sha = proposalContentSha256(body.envelope.data);
      const row = sha === null ? undefined : (await db.select().from(schema.decisions).where(and(
        eq(schema.decisions.tenantId, config.tenantId), eq(schema.decisions.projectId, run.projectId), eq(schema.decisions.decisionId, body.restricted.grantId))))[0];
      const a = (row?.affected?.[0] ?? null) as Record<string, unknown> | null;
      // Re-evaluate policy now: the stored allow is not enough once policy has changed or the grant has aged out.
      const current = evaluate({ kind: 'modify_policy', actor: 'administrator' }, ctx.policy);
      const expiresAt = typeof a?.['expiresAt'] === 'string' ? Date.parse(a['expiresAt']) : NaN;
      if (sha !== null && row && a && row.context === context(body.restricted.draftId, sha) && row.supersededBy === null
        && a['outcome'] === 'allow' && a['sourceClassification'] === 'restricted'
        && (a['targetClassification'] === 'public' || a['targetClassification'] === 'internal')
        && current.decision === 'allow' && a['policyVersion'] === current.policyVersion
        && Number.isFinite(expiresAt) && now().getTime() < expiresAt
        && (a['runId'] === null || a['runId'] === run.runId)) {
        grant = { grantId: row.decisionId, draftId: body.restricted.draftId, contentSha256: sha, sourceClassification: 'restricted', targetClassification: a['targetClassification'] };
      }
    }

    // H11 fix round 2 (I4): a Project Manager plan maps onto the run's current tasks (revises), reviewed with the same configuration.
    if (body.envelope.operation === 'pmPlan') {
      if (body.envelope.status !== 'ok') throw new AppError(422, 'proposal_not_acceptable', 'this proposal cannot be accepted', { reason: `status_${body.envelope.status}` });
      // Fix round 3: bound to the call that produced it. Its record (and served context) must pass H5's guard, and the plan must be the output it hashed.
      if (!body.agentProposal) throw new AppError(422, 'invalid_request', 'a Project Manager plan names the call that produced it', { reason: 'agent_proposal_missing' });
      const rec = await agentOutputGuard(db, { tenantId: config.tenantId, projectId: run.projectId, taskId: body.agentProposal.taskId }, body.agentProposal.routeRecordId, 'pmPlan');
      if (rec.outputSha256 !== pmPlanHash(body.envelope.data)) throw new AppError(409, 'plan_output_mismatch', 'this is not the plan the Project Manager call produced, so it is not accepted');
      const tasks = await derivePmPlanSpecs(db, { tenantId: config.tenantId, projectId: run.projectId, runId: run.runId, routeRecordId: body.agentProposal.routeRecordId, plan: body.envelope.data, settings, nanoBudgetChars: config.nanoInputBudgetChars });
      return reply.code(200).send({ expectedRevision: run.planRevision ?? 0, tasks, needsReview: false, droppedFields: [], issues: [] });
    }
    const r = reviewPlanProposal(body.envelope, cfg.data, {
      taskIdPrefix: newId('prop').replace(/_/g, '-'),
      ...(body.acknowledgedIssuePaths ? { acknowledgedIssuePaths: body.acknowledgedIssuePaths } : {}),
      ...(grant ? { grant } : {}),
      ...(body.restricted ? { declaredRestricted: true } : {}),
    });
    if (!r.ok) throw toAppError(r.error);
    return reply.code(200).send({
      expectedRevision: run.planRevision ?? 0,
      tasks: r.value.tasks,
      needsReview: r.value.needsReview,
      droppedFields: r.value.droppedFields,
      issues: r.value.issues.map((i) => ({ kind: i.kind, path: i.path, message: i.message })),
    });
  });

  // The server, not the browser, evaluates the policy change. The decision is persisted; the grant is bound to the draft
  // ID and content hash. The authenticated owner is the administrator for this single-owner deployment.
  app.post('/v1/projects/:id/draft-reclassifications', auth, async (req, reply) => {
    const uid = ownerOf(req);
    const projectId = idParam(req);
    const body = parseBody(ReclassifyBodySchema, req.body);
    await requireProject(db, config.tenantId, projectId);
    if (body.sourceClassification === 'secret') throw new AppError(422, 'policy_denied', 'secret drafts are never published', { reason: 'secret_never_published' });

    const decision = evaluate({ kind: 'modify_policy', actor: 'administrator' }, ctx.policy);
    const decisionId = newId('dec');
    const at = now();
    const expiresAt = new Date(at.getTime() + config.reclassificationGrantTtlSeconds * 1000).toISOString();
    await db.insert(schema.decisions).values({
      tenantId: config.tenantId, projectId, decisionId, context: context(body.draftId, body.contentSha256),
      options: [], rationale: redactSecrets(body.reason), author: uid,
      affected: [{ draftId: body.draftId, contentSha256: body.contentSha256, sourceClassification: body.sourceClassification, targetClassification: body.targetClassification, outcome: decision.decision, reason: decision.reason, policyVersion: decision.policyVersion, runId: body.runId ?? null, expiresAt }],
    });
    if (decision.decision === 'allow') {
      // A newer grant for the same draft supersedes the earlier ones.
      const earlier = await db.select().from(schema.decisions).where(and(eq(schema.decisions.tenantId, config.tenantId), eq(schema.decisions.projectId, projectId), isNull(schema.decisions.supersededBy)));
      for (const d of earlier) {
        if (d.decisionId !== decisionId && d.context.startsWith(`reclassify:${body.draftId}:`)) {
          await db.update(schema.decisions).set({ supersededBy: decisionId }).where(and(eq(schema.decisions.tenantId, config.tenantId), eq(schema.decisions.projectId, projectId), eq(schema.decisions.decisionId, d.decisionId)));
        }
      }
    }
    if (decision.decision !== 'allow') {
      throw new AppError(403, 'policy_denied', 'policy does not allow this reclassification', { reason: decision.reason, decision: decision.decision, decisionId });
    }
    return reply.code(201).send({
      grant: {
        grantId: decisionId, draftId: body.draftId, contentSha256: body.contentSha256, sourceClassification: body.sourceClassification,
        targetClassification: body.targetClassification, decision, expiresAt, runId: body.runId ?? null,
      },
    });
  });
}
