import { describe, it, expect } from 'vitest';
import { scrubEvent } from './analytics.js';

describe('scrubEvent', () => {
  it('strips auth credentials from every URL property, keeps the rest', () => {
    const event = scrubEvent({
      event: '$pageview',
      properties: {
        $current_url: 'https://cartotaco.com/reset-password?token_hash=abc&type=recovery',
        $referrer: 'https://cartotaco.com/auth/confirm?code=xyz',
        $pathname: '/reset-password',
        spot: 'https://cartotaco.com/?location=12',
        est_id: 12
      },
      $set_once: { $initial_current_url: 'https://cartotaco.com/#access_token=t&refresh_token=r' }
    });
    expect(event.properties.$current_url).toBe('https://cartotaco.com/reset-password?type=recovery');
    expect(event.properties.$referrer).toBe('https://cartotaco.com/auth/confirm');
    expect(event.properties.spot).toBe('https://cartotaco.com/?location=12');
    expect(event.properties.$pathname).toBe('/reset-password');
    expect(event.properties.est_id).toBe(12);
    expect(event.$set_once.$initial_current_url).toBe('https://cartotaco.com/');
  });
});
