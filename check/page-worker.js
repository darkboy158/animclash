// Web Worker for the browser page. See serve.js.
import { serve } from './serve.js';
import { exampleGlb } from './example.js';

const send = (message, transfer) => self.postMessage(message, transfer || []), answer = serve(send);
self.addEventListener('message', event => {
  if (event.data.type === 'example') { const bytes = exampleGlb(); send({ type: 'example', bytes }, [bytes.buffer]); } else
    answer(event.data);
});
