// src/hooks.server.js
// Server-side middleware for authentication and route protection

import { createSupabaseServerClient, getSession } from '$lib/auth';
import { redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { captureException } from '$lib/server/analytics.js';

// ponytail: LangChain and LangSmith read process.env, which Vite's dev server
// doesn't fill from .env (Vercel does). Copy the concierge's keys across.
for (const [key, value] of Object.entries(env)) {
  if (/^(ANTHROPIC|LANGSMITH|AGENT)_/.test(key)) process.env[key] ??= value;
}

/**
 * Server hook that runs on every request
 * - Creates Supabase client with cookie handling
 * - Stores session in event.locals for all routes
 * - Handles route protection logic
 */
export async function handle({ event, resolve }) {
  const url = event.url.pathname;

  // The public census is the same for everyone and cached at the edge: no
  // session lookup, so no refreshed auth cookie can land on a shared response
  if (url === '/api/census') return resolve(event);

  // Try to set up Supabase auth; if credentials are missing the app
  // should still render public pages (map, login, signup).
  try {
    event.locals.supabase = createSupabaseServerClient(event);
    event.locals.session = await getSession(event);
  } catch {
    event.locals.supabase = null;
    event.locals.session = null;
  }

  // ponytail: fallback for Supabase's default email template, which lands on "/?code=..."
  if (url === '/' && event.url.searchParams.has('code')) {
    throw redirect(303, `/auth/confirm?code=${event.url.searchParams.get('code')}`);
  }

  const session = event.locals.session;

  // Redirect authenticated users away from auth pages
  if (session && (url === '/login' || url === '/signup')) {
    throw redirect(303, '/');
  }

  // Redirect unauthenticated users away from protected pages
  if (!session && (url.startsWith('/profile') || url.startsWith('/submit') || url.startsWith('/favorites'))) {
    throw redirect(303, '/login');
  }

  return resolve(event);
}

/** Unexpected server errors go to PostHog's error tracking; 404s for unknown routes don't. */
export async function handleError({ error, event, status }) {
  console.error(error);
  if (status >= 500) await captureException(error, event.locals.session?.user?.id);
}
