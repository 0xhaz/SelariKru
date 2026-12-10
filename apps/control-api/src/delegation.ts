import { applyDelegation } from '@selarikru/workflow';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from './app.ts';
import { AppError } from './errors.ts';
import { ownerOf, parseBody } from './routes-owner.ts';
import { requireProject } from './store.ts';

/**
 * H11: delegation, applied by the server inside the owner's accepted plan and nowhere else, by the domain rule the workflow runs under its locks. An assignment the
 * plan does not cover is never applied: it comes back refused, for the owner. Each item is kept as sent, so a field the plan cannot authorise (a path, a budget, a
 * role) refuses the request rather than being dropped quietly.
 *
 * Only the owner's own assignment is served. v2 removed the Project Manager's agent-sourced delegation (the browser `pmDelegate` call bound to a route record, ruling
 * R4); it returns in V4 bound to an agent-step attempt id. The request schema is strict, so a body that still names a route record or a subject task is refused.
 */
const Assignment = z.object({ taskId: z.string().min(1).max(200), workerId: z.string().min(1).max(200) }).catchall(z.unknown());

/** The owner's own assignment (fix round 1, I3): from Action items, through the plan rule, recorded as the owner. No agent output is involved. */
export const OwnerDelegationRequestSchema = z.strictObject({
  planRevision: z.number().int().min(1),
  assignments: z.array(Assignment).min(1).max(12),
});

export function registerDelegationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config, now } = ctx;
  const tenantId = config.tenantId;
  app.post('/v1/projects/:id/runs/:runId/delegations/owner', { onRequest: [ctx.owner] }, async (req) => {
    const uid = ownerOf(req);
    const { id: projectId, runId } = req.params as { id: string; runId: string };
    await requireProject(db, tenantId, projectId);
    const body = parseBody(OwnerDelegationRequestSchema, req.body);
    const r = await applyDelegation({ db, now }, { tenantId, projectId, runId, planRevision: body.planRevision, assignments: body.assignments, actor: { kind: 'human', id: uid } });
    if (!r) throw new AppError(404, 'run_not_found', 'no such run');
    return { applied: r.apply, refused: r.refuse, autoDelegate: r.autoDelegate };
  });
}
