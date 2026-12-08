import { createSelfHealingDatabase } from '../database/createSelfHealingDatabase';

// Device-only app data (ChatGPT conversations, SMS4Sats history, VPN plans,
// gift-card profile). One JSON value per key. Used to live encrypted in
// blitzWalletUsers.appData; only chatGPT.credits still syncs there.
const APP_DATA_TABLE = 'app_data';

const appDataDB = createSelfHealingDatabase({
  name: 'APP_DATA.db',
  setup: db =>
    db.execAsync(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS ${APP_DATA_TABLE} (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );`),
});
const sqlLiteDB = appDataDB.db;

// Returns { [key]: parsedValue } for every stored key, or null if the read
// failed (callers must not treat that as an empty store).
export async function getAllAppData() {
  try {
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT key, value FROM ${APP_DATA_TABLE};`,
    );
    const result = {};
    for (const row of rows) {
      try {
        result[row.key] = JSON.parse(row.value);
      } catch {
        // Corrupt row: treat as missing.
      }
    }
    return result;
  } catch (err) {
    console.log('Error reading app data', err);
    return null;
  }
}

export async function setAppDataItem(key, value) {
  try {
    await sqlLiteDB.runAsync(
      `INSERT OR REPLACE INTO ${APP_DATA_TABLE} (key, value) VALUES (?, ?);`,
      [key, JSON.stringify(value)],
    );
    return true;
  } catch (err) {
    console.log('Error saving app data', key, err);
    return false;
  }
}

export async function deleteAppDataTable() {
  await sqlLiteDB.runAsync(`DROP TABLE IF EXISTS ${APP_DATA_TABLE};`);
  // Next query re-runs setup and recreates the table.
  appDataDB.invalidate();
  return true;
}
