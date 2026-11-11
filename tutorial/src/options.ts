import { parseArgs } from 'node:util';

export interface Options {
  headless: boolean;
  // Scales every pause, caption time and typing delay: 1 is slow enough for a live demo, 0.05 suits a test run.
  pace: number;
  frontend: string;
  studio: string;
  // The database the backend reports, unless given.
  database: string | undefined;
  // Seconds to wait for each state that RavenDB produces: an assessment, the checks against a new ruling.
  timeout: number;
  // A folder for a video of the run, unless empty.
  video: string | undefined;
  // A recorded run of the AppHost, whose first line is the command, replayed as a console before the app.
  startup: string | undefined;
}

export function parseOptions(): Options {
  const { values } = parseArgs({
    options: {
      headless: { type: 'boolean', default: false },
      pace: { type: 'string', default: '1' },
      frontend: { type: 'string', default: 'http://localhost:3000' },
      studio: { type: 'string', default: 'http://localhost:9360' },
      database: { type: 'string' },
      timeout: { type: 'string', default: '300' },
      video: { type: 'string' },
      startup: { type: 'string' }
    }
  });
  const url = (v: string) => v.replace(/\/$/, '');
  return {
    headless: values.headless!,
    pace: Number(values.pace),
    frontend: url(values.frontend!),
    studio: url(values.studio!),
    database: values.database,
    timeout: Number(values.timeout),
    video: values.video,
    startup: values.startup
  };
}
