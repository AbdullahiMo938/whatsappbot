import { ApiError } from './api';

/** A friendly message, plus the per-field problems the API listed (if any). */
export function errorInfo(err: unknown): { message: string; details: string[] } {
  if (err instanceof ApiError) {
    const details = Array.isArray(err.details) ? err.details.filter((d): d is string => typeof d === 'string') : [];
    return { message: details.length > 1 ? 'Please fix the following:' : err.message, details: details.length > 1 ? details : [] };
  }
  return { message: 'Something went wrong. Please try again.', details: [] };
}
