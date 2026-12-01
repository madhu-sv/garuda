import { jobStateLine, jobStatusText, retryJob, stopJob } from "../jobs/control.js";
import { JOBS_DIR, listJobs, loadJob } from "../jobs/job.js";
import type { Renderer } from "./renderer.js";

/**
 * `garuda jobs [status|stop|retry <id>]` (wishlist P0 1): job control from the shell, with no hand
 * edit of a job's JSON. `garuda jobs recover <id>` runs through the job runner (index.ts).
 */
export async function jobsCommand(
  root: string,
  action: string | undefined,
  id: string | undefined,
  renderer: Renderer,
): Promise<number> {
  try {
    if (action === undefined) {
      const jobs = await listJobs(root);
      if (jobs.length === 0) {
        renderer.info("No jobs in this project. Make a plan (/plan), then /schedule.");
        return 0;
      }
      renderer.info(
        [
          `Jobs (${JOBS_DIR}), newest first:`,
          ...jobs.map((j) => `  ${j.id}  ${jobStateLine(j)}  ${j.title}`),
          "Details: garuda jobs status <id>.",
        ].join("\n"),
      );
      return 0;
    }
    if (id === undefined) {
      renderer.error(`garuda jobs ${action} <job-id>`);
      return 1;
    }
    switch (action) {
      case "status":
        renderer.info(jobStatusText(await loadJob(root, id)));
        return 0;
      case "stop":
        renderer.info(await stopJob(root, id));
        return 0;
      case "retry":
        renderer.info(await retryJob(root, id));
        return 0;
      default:
        renderer.error(`"${action}" is not a job action. Use status, stop, retry or recover.`);
        return 1;
    }
  } catch (error) {
    renderer.error((error as Error).message);
    return 1;
  }
}
