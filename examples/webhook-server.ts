/**
 * Webhook receiver using Node's built-in `http` module + SDK signature verification.
 */
import { createServer } from 'node:http';
import { constructWebhookEvent, WebhookVerificationError } from '@xixu-me/dartnode-sdk';

const WEBHOOK_SECRET = process.env.DARTNODE_WEBHOOK_SECRET ?? 'whsec_replace_me';

function readRawBody(req: AsyncIterable<Buffer | string>): Promise<Buffer> {
  return (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
  })();
}

const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/webhooks/dartnode') {
    res.writeHead(404).end('Not found');
    return;
  }

  try {
    const rawBody = await readRawBody(req);
    const event = await constructWebhookEvent({
      payload: rawBody,
      headers: req.headers,
      secret: WEBHOOK_SECRET,
    });

    switch (event.type) {
      case 'service.provisioned':
        console.log(
          `VM #${event.data.service_id} (${event.data.hostname}) provisioned in ${event.data.region}`,
        );
        break;
      case 'invoice.paid':
        console.log(`Invoice #${event.data.invoice_id} paid: $${event.data.total}`);
        break;
      default:
        console.log(`Received ${event.type} (${event.id})`);
    }

    res.writeHead(200).end('OK');
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      res.writeHead(401).end(error.message);
      return;
    }
    res.writeHead(500).end('Internal error');
  }
});

server.listen(3000, () => {
  console.log('Listening for DartNode webhooks on http://localhost:3000/webhooks/dartnode');
});
