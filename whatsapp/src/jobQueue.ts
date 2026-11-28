/**
 * Options every PMS job function shares. The schedule for these jobs now lives in the PAY repo
 * (functions/src/scheduler/registry.ts); PAY's single `schedulerHub` job puts a task on each job's queue.
 *   region                      us-central1: Cloud Scheduler / Cloud Tasks are not offered in africa-south1.
 *   retryConfig.maxAttempts 1   a failed run is NOT retried blindly (the old scheduled functions did not retry either).
 *   rateLimits.maxConcurrent 1  the queue never runs two copies of the same job at once.
 */
export const JOB_QUEUE = {
  region: 'us-central1',
  retryConfig: { maxAttempts: 1 },
  rateLimits: { maxConcurrentDispatches: 1 },
} as const;
