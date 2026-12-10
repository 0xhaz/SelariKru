import { lazy, useMemo } from 'react';
import { RestrictedDraftHold } from '@selarikru/inference-firebase-web';
import { AppShell } from './AppShell.tsx';
import { OnboardingView } from '../features/onboarding/OnboardingView.tsx';
import { createDemoOnboardingApi } from '../features/onboarding/demo-api.ts';
import { createCloudQuota } from '../features/hosted/cloud-quota.ts';
import { useDemoSession } from './demo-session.ts';

const AssistantPanel = lazy(() => import('../features/assistant/AssistantPanel.tsx').then((m) => ({ default: m.AssistantPanel })));

/**
 * H9: the hosted demo (pnpm build:hosted), on demo data (the mock data source, labelled Demo data everywhere, with no control API and no Auth Emulator).
 * V1: no AI runs in the browser, so no model is called here either. Every AI action (the Assistant, the Project Manager, the task agents, the onboarding guide)
 * says no provider is connected (Settings › Providers).
 */
export default function HostedRoot() {
  const fixtureId = new URLSearchParams(window.location.search).get('fixture') ?? 'feature-delivery';
  // The hosted demo opens on the project that uses every route (Local only, Local first, Cloud first, Cloud only, a restricted lock), as the tour does.
  const { session, project, store, playback } = useDemoSession(fixtureId);
  const quota = useMemo(() => createCloudQuota(), []);
  const hold = useMemo(() => new RestrictedDraftHold(), []);
  const onboardingApi = useMemo(() => createDemoOnboardingApi({ reviewLocally: true }), []);
  if (!session || !store || !project) return <p role="status" className="p-6 text-muted">Loading demo data</p>;
  return (
    <AppShell
      store={store} mode="mock" projectLabel={project.name} playback={playback}
      hosted={{ quota }}
      assistant={<AssistantPanel adapter={null} api={null} hold={hold} defaults={{ projectId: project.projectId, runId: '' }} />}
      onboarding={<OnboardingView api={onboardingApi} adapter={null} hold={hold} mode="mock" />}
    />
  );
}
