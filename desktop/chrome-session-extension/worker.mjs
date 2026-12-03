import { connectChromeSession } from './link.mjs';
import { startSessionWorker } from './session-worker.mjs';

startSessionWorker(chrome, connectChromeSession);
