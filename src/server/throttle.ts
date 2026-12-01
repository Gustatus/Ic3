/**
 * Durable rate limiting (one row per key in `rate_limits`) for anything that
 * must hold across serverless instances — admin login, order lookup.
 * The implementation lives with the admin auth code; this is its public door.
 */
export { throttle, clearThrottle, isThrottled, type ThrottleResult } from "./admin/auth";
