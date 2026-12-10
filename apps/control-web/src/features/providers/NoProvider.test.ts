import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NoProvider, PROVIDERS_HREF } from './NoProvider.tsx';
import { settingsSection } from '../../shell/views.ts';

const html = renderToStaticMarkup(createElement(NoProvider));
const text = html.replace(/<[^>]+>/g, '');

describe('NoProvider', () => {
  it('says exactly that no AI provider is connected, and where to connect one', () => {
    expect(text).toBe('No AI provider connected. Settings › Providers.');
    expect(html).toContain('data-testid="no-provider"');
  });

  it('links "Settings › Providers" to the Providers section of Settings', () => {
    expect(PROVIDERS_HREF).toBe('#/settings?section=providers');
    expect(html).toMatch(/<a [^>]*href="#\/settings\?section=providers"[^>]*>Settings › Providers<\/a>/);
    expect(settingsSection(new URLSearchParams(PROVIDERS_HREF.split('?')[1]).get('section'))).toEqual({ tab: 'providers', sub: null });
  });
});
