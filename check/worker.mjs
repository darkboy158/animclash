// Worker thread for Node. See serve.js.
import { parentPort } from 'node:worker_threads';
import { serve } from './serve.js';

const answer = serve((message, transfer) => parentPort.postMessage(message, transfer));
parentPort.on('message', answer);
