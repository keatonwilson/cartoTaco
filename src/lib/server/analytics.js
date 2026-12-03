// Server-side PostHog: the concierge's per-request summary and server errors.
// Same project key as the browser (it's a public key). Without one, nothing is
// sent. The *Immediate calls await the upload, since Vercel freezes the
// function once the response is out (the same trap as the LangSmith traces, #92).
import { PostHog } from 'posthog-node';

const KEY = import.meta.env.VITE_POSTHOG_KEY;
const ENV = import.meta.env.VITE_VERCEL_ENV || import.meta.env.MODE;

const client = KEY
  ? new PostHog(KEY, { host: import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com', flushAt: 1, flushInterval: 0 })
  : null;

/** Never throws: analytics must not fail a request. */
export async function capture(distinctId, event, properties) {
  await client?.captureImmediate({ distinctId, event, properties: { ...properties, env: ENV } })
    .catch((err) => console.error('posthog', err.message));
}

export async function captureException(error, distinctId) {
  await client?.captureExceptionImmediate(error, { distinctId, properties: { env: ENV } })
    .catch((err) => console.error('posthog', err.message));
}
