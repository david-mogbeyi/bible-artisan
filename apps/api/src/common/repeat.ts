import { Logger } from '@nestjs/common';

/**
 * Runs `job` now and then every `intervalMs`, never two at once. A failed run logs one content-free
 * line and waits for the next. Returns a function that stops it.
 */
export function repeat(name: string, intervalMs: number, job: () => Promise<unknown>): () => void {
  const logger = new Logger('Schedule');
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await job();
    } catch (error) {
      logger.error('scheduled_job_failed', {
        job: name,
        errorType: error instanceof Error ? error.constructor.name : typeof error,
      });
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return () => clearInterval(timer);
}
