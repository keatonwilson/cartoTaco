// Product analytics (PostHog). Without VITE_POSTHOG_KEY nothing is sent, so
// local dev, tests and CI stay silent. Users are identified by their Supabase
// uuid only, never email. See docs/MONITORING.md for the dashboard.
import posthog from 'posthog-js';
import { browser } from '$app/environment';

const KEY = import.meta.env.VITE_POSTHOG_KEY;
let ready = false;

export function initAnalytics() {
  if (!browser || !KEY || ready) return;
  posthog.init(KEY, {
    api_host: import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com',
    // SvelteKit navigations and the ?location= pushState count as pageviews
    capture_pageview: 'history_change',
    capture_pageleave: true,
    person_profiles: 'identified_only',
    capture_exceptions: true,
    disable_session_recording: true
  });
  // Vercel fills VITE_VERCEL_ENV: production, preview (staging included) or development
  posthog.register({ env: import.meta.env.VITE_VERCEL_ENV || import.meta.env.MODE });
  ready = true;
}

/** @param {string} event @param {Record<string, unknown>} [props] */
export function track(event, props) {
  if (ready) posthog.capture(event, props);
}

/** @param {string|null|undefined} userId - the Supabase uuid, or nothing on sign-out */
export function identify(userId) {
  if (!ready) return;
  if (userId) {
    if (posthog.get_distinct_id() !== userId) posthog.identify(userId);
  } else if (posthog.get_property('$user_state') === 'identified') {
    // Signed out: a fresh anonymous id, so the next person on this browser isn't merged in
    posthog.reset();
  }
}
