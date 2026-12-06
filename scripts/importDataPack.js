import { connectDatabase, isMongoActive } from '../config/db.js';
import { loadSahulatDataPack } from '../services/csvImporter.js';
import { Service } from '../models/Service.js';
import { ProviderProfile } from '../models/ProviderProfile.js';
import { HistoricalRecord } from '../models/HistoricalRecord.js';

async function runImport() {
  const pack = loadSahulatDataPack();
  if (!pack.loaded) {
    throw new Error('Could not locate Sahulat CSV files in backend/data.');
  }

  console.log('[Sahulat CSV Importer] Parsed CSV pack summary:');
  console.log(`  - Source directory:     ${pack.assetDir}`);
  console.log(`  - Services:             ${pack.services.length}`);
  console.log(`  - Providers:            ${pack.providers.length}`);
  console.log(`  - Customers directory:  ${pack.customers.length}`);
  console.log(`  - Historical bookings:  ${pack.historicalBookings.length}`);
  console.log(`  - Historical payments:  ${pack.historicalPayments.length}`);

  const db = await connectDatabase();
  if (isMongoActive()) {
    for (const svc of pack.services) {
      await Service.updateOne({ serviceId: svc.serviceId }, { $set: svc }, { upsert: true });
    }
    for (const prov of pack.providers) {
      await ProviderProfile.updateOne(
        { externalProviderId: prov.externalProviderId },
        { $setOnInsert: prov },
        { upsert: true }
      );
    }

    const bulkHistorical = [...pack.historicalBookings, ...pack.historicalPayments].map((doc) => ({
      updateOne: {
        filter: { externalId: doc.externalId },
        update: { $setOnInsert: doc },
        upsert: true,
      },
    }));
    if (bulkHistorical.length > 0) {
      await HistoricalRecord.bulkWrite(bulkHistorical, { ordered: false });
    }
    console.log('[Sahulat CSV Importer] Upserted records into MongoDB collections.');
  } else {
    console.log(
      `[Sahulat CSV Importer] Mode=${db.mode}. Verified CSV parse counts; set MONGODB_URI to persist to MongoDB Atlas.`
    );
  }
  process.exit(0);
}

runImport().catch((err) => {
  console.error('[Sahulat CSV Importer] Error:', err.message);
  process.exit(1);
});
