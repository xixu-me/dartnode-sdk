import { ExitCode, runCli } from './index.js';

const controller = new AbortController();
let signalCount = 0;

const onSignal = (): void => {
  signalCount += 1;
  if (signalCount === 1) {
    controller.abort();
  } else {
    process.stderr.write('\nAborted.\n');
    process.exit(ExitCode.INTERRUPTED);
  }
};

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

const exitCode = await runCli(process.argv.slice(2), { signal: controller.signal });
process.exitCode = exitCode;
