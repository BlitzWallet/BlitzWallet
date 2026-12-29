import { createSelfHealingDatabase } from '../database/createSelfHealingDatabase';

export const CACHED_POOLS = 'SAVED_POOLS';
const CACHED_POOLS_TABLE = 'poolsTable';
const CONTRIBUTIONS_TABLE = 'contributionsTable';
const OPEN_CONTRIBUTIONS_TABLE = 'openContributionsTable';

// Tries to settle one contribution, over its lifetime and across restarts.
export const MAX_SETTLE_ATTEMPTS = 30;

// Idempotent schema creation, re-run on every (re)open so a self-heal reopen
// restores tables/indexes.
const setupPoolsSchema = async db => {
  await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS ${CACHED_POOLS_TABLE} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        createdBy TEXT NOT NULL,
        storageObject TEXT NOT NULL,
        lastUpdated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ${CONTRIBUTIONS_TABLE} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contributionId TEXT NOT NULL UNIQUE,
        poolId TEXT NOT NULL,
        storageObject TEXT NOT NULL,
        createdAtSeconds INTEGER NOT NULL,
        createdAtNanos INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS ${OPEN_CONTRIBUTIONS_TABLE} (
        contributionId TEXT PRIMARY KEY,
        poolId TEXT NOT NULL,
        storageObject TEXT NOT NULL,
        paid INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0
      );
    `);

  // Migrate: add createdAtNanos column if it doesn't exist (for existing users)
  try {
    const colCheck = await db.getFirstAsync(`
        SELECT COUNT(*) AS count FROM pragma_table_info('${CONTRIBUTIONS_TABLE}')
        WHERE name='createdAtNanos';
      `);
    if (colCheck.count === 0) {
      await db.execAsync(`
          ALTER TABLE ${CONTRIBUTIONS_TABLE}
          ADD COLUMN createdAtNanos INTEGER NOT NULL DEFAULT 0;
        `);
    }
  } catch (migrationError) {
    console.warn('Contributions migration warning:', migrationError);
  }

  try {
    await db.execAsync(`
        CREATE INDEX IF NOT EXISTS idx_pool_uuid ON ${CACHED_POOLS_TABLE}(uuid);
        CREATE INDEX IF NOT EXISTS idx_pool_lastUpdated ON ${CACHED_POOLS_TABLE}(lastUpdated);
        CREATE INDEX IF NOT EXISTS idx_contrib_poolId ON ${CONTRIBUTIONS_TABLE}(poolId);
        CREATE INDEX IF NOT EXISTS idx_contrib_createdAt ON ${CONTRIBUTIONS_TABLE}(poolId, createdAtSeconds);
      `);
  } catch (indexError) {
    console.warn('Pool index creation warning (can be ignored):', indexError);
  }
};

const poolsDB = createSelfHealingDatabase({
  name: `${CACHED_POOLS}.db`,
  setup: setupPoolsSchema,
});

export const isPoolDatabaseOpen = () => poolsDB.isOpen();

const getDatabase = () => poolsDB.ensureReady();

export const initPoolDb = async () => {
  try {
    await poolsDB.reinitialize();
    return true;
  } catch (err) {
    console.error('initPoolDb error:', err);
    return false;
  }
};

export const savePoolLocal = async poolObj => {
  try {
    if (!poolObj?.poolId) {
      throw new Error('Pool poolId is required');
    }
    if (!poolObj?.creatorUUID) {
      throw new Error('Pool creatorUUID is required');
    }

    const db = await getDatabase();

    if (!db) {
      throw new Error('Database connection is not available');
    }

    let existing = null;
    try {
      existing = await db.getFirstAsync(
        `SELECT * FROM ${CACHED_POOLS_TABLE} WHERE uuid = ?`,
        [poolObj.poolId],
      );
    } catch (queryError) {
      console.warn(
        'Query for existing pool failed, proceeding with insert:',
        queryError,
      );
    }

    const serialized = JSON.stringify(poolObj);
    const lastUpdated = poolObj.lastUpdated || Date.now();

    if (!existing) {
      console.log('Inserting new pool...');
      await db.runAsync(
        `INSERT INTO ${CACHED_POOLS_TABLE} (uuid, createdBy, storageObject, lastUpdated)
         VALUES (?, ?, ?, ?)`,
        [poolObj.poolId, poolObj.creatorUUID, serialized, lastUpdated],
      );
    } else {
      console.log('Updating existing pool...');
      await db.runAsync(
        `UPDATE ${CACHED_POOLS_TABLE}
         SET storageObject = ?, lastUpdated = ?, createdBy = ?
         WHERE uuid = ?`,
        [serialized, lastUpdated, poolObj.creatorUUID, poolObj.poolId],
      );
    }

    console.log('Pool saved locally:', poolObj.poolId);
    return true;
  } catch (err) {
    console.error('savePoolLocal error:', err);
    throw new Error(`Unable to save pool locally: ${err.message}`);
  }
};

export const deletePoolLocal = async poolId => {
  try {
    if (!poolId) {
      throw new Error('No poolId provided for deletion');
    }

    const db = await getDatabase();
    const result = await db.runAsync(
      `DELETE FROM ${CACHED_POOLS_TABLE} WHERE uuid = ?`,
      [poolId],
    );

    console.log(`Deleted ${result.changes} pool(s) with ID: ${poolId}`);
    return result.changes > 0;
  } catch (err) {
    console.error('deletePoolLocal error:', err);
    throw new Error(`Unable to delete pool: ${err.message}`);
  }
};

export const getAllLocalPools = async () => {
  try {
    const db = await getDatabase();
    const result = await db.getAllAsync(
      `SELECT * FROM ${CACHED_POOLS_TABLE} ORDER BY lastUpdated DESC`,
    );

    console.log(`Retrieved ${result.length} pools from database`);

    const pools = result
      .map(r => {
        try {
          return JSON.parse(r.storageObject);
        } catch (parseErr) {
          console.error(
            'Error parsing pool object:',
            parseErr,
            'Raw data:',
            r.storageObject,
          );
          return null;
        }
      })
      .filter(pool => pool !== null);

    return pools;
  } catch (err) {
    console.error('getAllLocalPools error:', err);
    return [];
  }
};

export const getPoolByUuid = async poolId => {
  try {
    if (!poolId) {
      console.error('No poolId provided for query');
      return null;
    }

    const db = await getDatabase();
    const result = await db.getFirstAsync(
      `SELECT * FROM ${CACHED_POOLS_TABLE} WHERE uuid = ?`,
      [poolId],
    );

    if (!result) {
      console.log(`No pool found with ID: ${poolId}`);
      return null;
    }

    try {
      return JSON.parse(result.storageObject);
    } catch (parseErr) {
      console.error('Error parsing pool object:', parseErr);
      return null;
    }
  } catch (err) {
    console.error('getPoolByUuid error:', err);
    return null;
  }
};

export const updatePoolLocal = async (poolId, updatedFields) => {
  try {
    if (!poolId) {
      throw new Error('Pool poolId is required');
    }

    const db = await getDatabase();

    if (!db) {
      throw new Error('Database connection is not available');
    }

    const existing = await db.getFirstAsync(
      `SELECT * FROM ${CACHED_POOLS_TABLE} WHERE uuid = ?`,
      [poolId],
    );

    if (!existing) {
      throw new Error(`Pool with ID ${poolId} not found`);
    }

    let existingPool;
    try {
      existingPool = JSON.parse(existing.storageObject);
    } catch (parseErr) {
      throw new Error('Failed to parse existing pool data');
    }

    const updatedPool = {
      ...existingPool,
      ...updatedFields,
      poolId,
      lastUpdated: Date.now(),
    };

    const serialized = JSON.stringify(updatedPool);

    const result = await db.runAsync(
      `UPDATE ${CACHED_POOLS_TABLE}
       SET storageObject = ?, lastUpdated = ?, createdBy = ?
       WHERE uuid = ?`,
      [serialized, updatedPool.lastUpdated, updatedPool.creatorUUID, poolId],
    );

    if (result.changes === 0) {
      throw new Error('Pool update failed - no rows affected');
    }

    console.log('Pool updated successfully:', poolId);
    return updatedPool;
  } catch (err) {
    console.error('updatePoolLocal error:', err);
    throw new Error(`Unable to update pool: ${err.message}`);
  }
};

export const deletePoolTable = async () => {
  try {
    const db = await getDatabase();
    await db.runAsync(`DROP TABLE IF EXISTS ${CACHED_POOLS_TABLE};`);
    console.log(`Table ${CACHED_POOLS_TABLE} deleted successfully`);
  } catch (error) {
    console.error('Error deleting table:', error);
  }
};

// --- Contributions CRUD ---

function extractCreatedAtTimestamp(contribution) {
  if (contribution.createdAt?.seconds) {
    return {
      seconds: contribution.createdAt.seconds,
      nanos: contribution.createdAt.nanoseconds || 0,
    };
  }
  if (typeof contribution.createdAt === 'number') {
    return { seconds: Math.floor(contribution.createdAt / 1000), nanos: 0 };
  }
  return { seconds: Math.floor(Date.now() / 1000), nanos: 0 };
}

export const saveContributionLocal = async contribution => {
  try {
    const db = await getDatabase();
    const serialized = JSON.stringify(contribution);
    await db.runAsync(
      `INSERT OR REPLACE INTO ${CONTRIBUTIONS_TABLE}
       (contributionId, poolId, storageObject, createdAtSeconds, createdAtNanos)
       VALUES (?, ?, ?, ?, ?)`,
      [
        contribution.contributionId,
        contribution.poolId,
        serialized,
        // Not from the server: must not count as the newest one downloaded, or
        // older ones still missing here would be skipped.
        0,
        0,
      ],
    );
  } catch (err) {
    console.error('saveContributionLocal error:', err);
  }
};

export const saveContributionsBatch = async contributions => {
  if (!contributions.length) return;
  try {
    const db = await getDatabase();
    const statement = await db.prepareAsync(
      `INSERT OR REPLACE INTO ${CONTRIBUTIONS_TABLE}
       (contributionId, poolId, storageObject, createdAtSeconds, createdAtNanos)
       VALUES (?, ?, ?, ?, ?)`,
    );

    try {
      // They come newest first. Oldest first, a save that stops midway leaves
      // only newer ones missing, which the next sync downloads.
      for (const c of [...contributions].reverse()) {
        const { seconds, nanos } = extractCreatedAtTimestamp(c);
        await statement.executeAsync([
          c.contributionId,
          c.poolId,
          JSON.stringify(c),
          seconds,
          nanos,
        ]);
      }
    } finally {
      await statement.finalizeAsync();
    }
  } catch (err) {
    console.error('saveContributionsBatch error:', err);
  }
};

export const getContributionsForPool = async poolId => {
  try {
    const db = await getDatabase();
    const result = await db.getAllAsync(
      `SELECT * FROM ${CONTRIBUTIONS_TABLE} WHERE poolId = ? ORDER BY createdAtSeconds DESC`,
      [poolId],
    );

    return result
      .map(r => {
        try {
          return JSON.parse(r.storageObject);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          extractCreatedAtTimestamp(b).seconds -
          extractCreatedAtTimestamp(a).seconds,
      );
  } catch (err) {
    console.error('getContributionsForPool error:', err);
    return [];
  }
};

export const getLatestContributionTimestamp = async poolId => {
  try {
    const db = await getDatabase();
    const result = await db.getFirstAsync(
      `
      SELECT 
        CASE 
          WHEN createdAtSeconds > 9999999999 
            THEN CAST(createdAtSeconds / 1000 AS INTEGER)
          ELSE createdAtSeconds
        END as normalizedSeconds,
        createdAtNanos
      FROM ${CONTRIBUTIONS_TABLE}
      WHERE poolId = ?
      ORDER BY normalizedSeconds DESC, createdAtNanos DESC
      LIMIT 1
      `,
      [poolId],
    );
    return {
      seconds: result?.normalizedSeconds || 0,
      nanos: result?.createdAtNanos || 0,
    };
  } catch (err) {
    console.error('getLatestContributionTimestamp error:', err);
    return { seconds: 0, nanos: 0 };
  }
};

export const deleteContributionsForPool = async poolId => {
  try {
    const db = await getDatabase();
    await db.runAsync(`DELETE FROM ${CONTRIBUTIONS_TABLE} WHERE poolId = ?`, [
      poolId,
    ]);
  } catch (err) {
    console.error('deleteContributionsForPool error:', err);
  }
};

export const deleteContributionsTable = async () => {
  try {
    const db = await getDatabase();
    await db.runAsync(`DROP TABLE IF EXISTS ${CONTRIBUTIONS_TABLE};`);
    console.log(`Table ${CONTRIBUTIONS_TABLE} deleted successfully`);
  } catch (error) {
    console.error('Error deleting contributions table:', error);
  }
};

// --- Open contributions: payment result unknown, or not counted by the pool ---

// Saves that a contribution is about to be paid. Resolves false, saving
// nothing, while another one to this pool has an unknown result: that one may
// then be looked up again. Rejects when it can't be saved: then nothing may be
// sent.
export const openContribution = async contribution => {
  const db = await getDatabase();
  const { contributionId, poolId } = contribution;
  const { changes } = await db.runAsync(
    `INSERT INTO ${OPEN_CONTRIBUTIONS_TABLE}
     (contributionId, poolId, storageObject)
     SELECT ?, ?, ? WHERE NOT EXISTS (
       SELECT 1 FROM ${OPEN_CONTRIBUTIONS_TABLE} WHERE poolId = ? AND paid = 0
     )`,
    [contributionId, poolId, JSON.stringify(contribution), poolId],
  );
  if (changes > 0) return true;
  await db.runAsync(
    `UPDATE ${OPEN_CONTRIBUTIONS_TABLE} SET attempts = 0
     WHERE poolId = ? AND paid = 0`,
    [poolId],
  );
  return false;
};

// Counts a try to settle. Resolves false when none are left (or it is gone).
export const countSettleAttempt = async contributionId => {
  const db = await getDatabase();
  const { changes } = await db.runAsync(
    `UPDATE ${OPEN_CONTRIBUTIONS_TABLE} SET attempts = attempts + 1
     WHERE contributionId = ? AND attempts < ?`,
    [contributionId, MAX_SETTLE_ATTEMPTS],
  );
  return changes > 0;
};

export const markContributionPaid = async contribution => {
  try {
    const db = await getDatabase();
    await db.runAsync(
      `UPDATE ${OPEN_CONTRIBUTIONS_TABLE} SET storageObject = ?, paid = 1
       WHERE contributionId = ?`,
      [JSON.stringify(contribution), contribution.contributionId],
    );
  } catch (err) {
    console.error('markContributionPaid error:', err);
  }
};

export const deleteOpenContribution = async contributionId => {
  try {
    const db = await getDatabase();
    await db.runAsync(
      `DELETE FROM ${OPEN_CONTRIBUTIONS_TABLE} WHERE contributionId = ?`,
      [contributionId],
    );
  } catch (err) {
    console.error('deleteOpenContribution error:', err);
  }
};

// Rejects when they can't be read: an empty list means nothing is open.
export const getOpenContributions = async () => {
  const db = await getDatabase();
  const rows = await db.getAllAsync(
    `SELECT * FROM ${OPEN_CONTRIBUTIONS_TABLE}`,
  );
  return rows.map(row => ({
    contribution: JSON.parse(row.storageObject),
    paid: row.paid === 1,
  }));
};

export const deleteOpenContributionsTable = async () => {
  try {
    const db = await getDatabase();
    await db.runAsync(`DROP TABLE IF EXISTS ${OPEN_CONTRIBUTIONS_TABLE};`);
  } catch (error) {
    console.error('Error deleting open contributions table:', error);
  }
};
