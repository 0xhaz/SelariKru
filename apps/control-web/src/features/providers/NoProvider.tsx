import { settingsHref } from '../../shell/views.ts';

/** Where "Settings › Providers" goes: the Providers section of Settings. */
export const PROVIDERS_HREF = settingsHref('providers');

/**
 * V1: no AI runs in the browser any more, and no provider can be connected yet. Every AI action shows this one line in its place, with a link to Settings › Providers.
 */
export function NoProvider({ className = '' }: { className?: string }) {
  return (
    <p data-testid="no-provider" className={`text-sm text-muted ${className}`.trim()}>
      No AI provider connected. <a className="text-active underline underline-offset-2" href={PROVIDERS_HREF}>Settings › Providers</a>.
    </p>
  );
}
