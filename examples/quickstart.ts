/**
 * Quickstart: inspect account, list active compute instances, and check balance.
 *
 * Run (after `npm run build`):
 *   DARTNODE_API_TOKEN=dnt_... node examples/quickstart.ts
 */
import { DartNode, DartNodeAPIError } from '@xixu-me/dartnode-sdk';

async function main() {
  const client = new DartNode({
    apiKey: process.env.DARTNODE_API_TOKEN,
    hooks: {
      onResponse: ({ method, url, status, durationMs, rateLimit }) => {
        console.log(
          `[${status}] ${method} ${url} (${durationMs}ms, remaining=${rateLimit?.remaining ?? 'n/a'})`,
        );
      },
    },
  });

  const account = await client.account.get();
  console.log(`Hello, ${account.first_name} ${account.last_name} (${account.email})`);

  const balance = await client.billing.getBalance();
  const credit = balance.balance < 0 ? Math.abs(balance.balance).toFixed(2) : '0.00';
  console.log(`Available credit: ${credit} ${balance.currency}`);

  console.log('\nCompute instances:');
  for await (const vm of client.compute.list({ per_page: 25 })) {
    console.log(
      `  #${vm.id} ${vm.hostname} [${vm.status}] ${vm.primary_ip} (${vm.cpu.cores} vCPU, ${vm.memory.total_mb}MB RAM, ${vm.region})`,
    );
  }
}

main().catch((err: unknown) => {
  if (err instanceof DartNodeAPIError) {
    console.error(`DartNode API error (${err.effectiveStatus}): ${err.message}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});
