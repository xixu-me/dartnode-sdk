/**
 * Deploy workflow: inspect plans/regions/OS templates, estimate cost,
 * deploy a new VM, wait until running, and set reverse DNS.
 */
import { DartNode, PaymentRequiredError } from '@xixu-me/dartnode-sdk';

async function main() {
  const client = new DartNode({ apiKey: process.env.DARTNODE_API_TOKEN });

  // 1. Browse available catalog options
  const [plans, regions, osTemplates] = await Promise.all([
    client.deploy.listPlans(),
    client.deploy.listRegions(),
    client.deploy.listOsTemplates(),
  ]);
  console.log({ plans, regions, osTemplates });

  const deployRequest = {
    plan_id: 1,
    region: 'us-dal',
    hostname: 'app-prod-01.example.com',
    os: 1,
    os_version: 5,
    backups: true,
    ddos: false,
    cycle: 1 as const,
  };

  // 2. Estimate price before charging account credit
  const estimate = await client.deploy.estimate(deployRequest);
  console.log('Estimated cost:', estimate);

  // 3. Deploy VM
  try {
    const { deploy } = await client.deploy.create(deployRequest);
    console.log(
      `Order ${deploy.order_id} created -> Service #${deploy.service_id} (${deploy.status})`,
    );

    // 4. Poll until the instance finishes provisioning
    const vm = await client.compute.waitFor(deploy.service_id, (s) => s.status === 'running', {
      intervalMs: 10_000,
      timeoutMs: 10 * 60_000,
    });
    console.log(`Service #${vm.id} is running!`);

    // 5. Configure reverse DNS on the primary IPv4 address
    const primary = vm.ips.find((ip) => ip.is_primary && ip.type === 'ipv4');
    if (primary) {
      const rdns = await client.network.ips.setRdns(primary.address, {
        value: 'app-prod-01.example.com',
      });
      console.log('rDNS:', rdns.message);
    }
  } catch (error) {
    if (error instanceof PaymentRequiredError) {
      console.error('Insufficient account credit to deploy.');
    } else {
      throw error;
    }
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
