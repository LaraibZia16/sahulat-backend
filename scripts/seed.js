import { connectDatabase } from '../config/db.js';
import { initializeDataStore } from '../services/dataStore.js';
import { env } from '../config/env.js';

async function runSeed() {
  const db = await connectDatabase();
  const store = await initializeDataStore();
  console.log('[Sahulat Seed] Completed successfully.');
  console.log(`[Sahulat Seed] Storage mode: ${db.mode} (${store.mode})`);
  console.log('[Sahulat Seed] Seeded demo accounts (credentials configured via env):');
  console.log(`  - Admin:            ${env.demoAccounts.adminEmail}`);
  console.log(`  - Customer:         ${env.demoAccounts.customerEmail}`);
  console.log(`  - Verified Provider:${env.demoAccounts.providerEmail}`);
  console.log(`  - Pending Provider: ${env.demoAccounts.pendingProviderEmail}`);
  process.exit(0);
}

runSeed().catch((err) => {
  console.error('[Sahulat Seed] Failed:', err);
  process.exit(1);
});
