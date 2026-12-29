import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';
import { getTwoWeeksAgoDate } from '../rotateAddressDateChecker';
import { decryptMessage } from '../messaging/encodingAndDecodingMessages';
import EventEmitter from 'events';
import { handleEventEmitterPost } from '../handleEventEmitters';
import { openDatabaseAsync } from 'expo-sqlite';
export const POS_TRANSACTION_TABLE_NAME = 'POS_TRANSACTIONS';

export const POS_LAST_RECEIVED_TIME = 'LAST_RECEIVED_POS_EVENT';
export const POS_EVENT_UPDATE = 'POS_EVENT_UPDATE';
export const DID_OPEN_TABLES_EVENT_NAME = 'DID_OPEN_POS_TABLES';
export const pointOfSaleEventEmitter = new EventEmitter();

let sqlLiteDB;
let messageQueue = [];
// Rows a failed write left out, saved with the next ones: the catch-up starts
// after the newest saved row, so saving only newer ones would lose these.
let unsaved = { privateKey: null, list: [] };
let isProcessing = false;
let isInitialized = false;
let initPromise = null;

async function openDBConnection() {
  if (!initPromise) {
    initPromise = (async () => {
      sqlLiteDB = await openDatabaseAsync(`${POS_TRANSACTION_TABLE_NAME}.db`);
      isInitialized = true;
      return sqlLiteDB;
    })();
  }
  return initPromise;
}

export const isSavedPOSTxsDatabaseOpen = () => {
  return isInitialized;
};

export const ensurePOSDatabaseReady = async () => {
  if (!isInitialized) {
    await openDBConnection();
  }
  return sqlLiteDB;
};

export const initializePOSTransactionsDatabase = async () => {
  try {
    await ensurePOSDatabaseReady();
    await sqlLiteDB.execAsync('PRAGMA journal_mode = WAL;');

    await sqlLiteDB.execAsync(`
      CREATE TABLE IF NOT EXISTS ${POS_TRANSACTION_TABLE_NAME} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipAmountSats INTEGER NOT NULL,
        orderAmountSats INTEGER NOT NULL,
        serverName TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        dbDateAdded INTEGER NOT NULL UNIQUE,
        didPay INTEGER DEFAULT 0
      );
    `);

    // Now check if the column exists and add it if necessary
    const result = await sqlLiteDB.getFirstAsync(`
      SELECT COUNT(*) AS count FROM pragma_table_info('${POS_TRANSACTION_TABLE_NAME}') 
      WHERE name='didPay';
    `);

    if (result.count === 0) {
      // Add the new column if it doesn't exist
      await sqlLiteDB.execAsync(`
        ALTER TABLE ${POS_TRANSACTION_TABLE_NAME} 
        ADD COLUMN didPay INTEGER DEFAULT 0;
      `);
    }

    console.log('POS TRANSACTIONS TABLE READY');

    return true;
  } catch (err) {
    console.log('error opening pos txs database', err);

    return false;
  }
};

export const getSavedPOSTransactions = async () => {
  try {
    await ensurePOSDatabaseReady();
    const result = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${POS_TRANSACTION_TABLE_NAME} ORDER BY timestamp DESC;`,
    );

    if (!result.length) return [];

    console.log('result', result);
    let newestTimestap = result[0].timestamp;

    const retrivedLocalStorageItem = await getLocalStorageItem(
      POS_LAST_RECEIVED_TIME,
    );
    const savedNewestTime = JSON.parse(retrivedLocalStorageItem) || 0;
    const convertedTime = newestTimestap || getTwoWeeksAgoDate();

    console.log(
      'timestapms in get cached messsages(savedTime, convertedTime)',
      savedNewestTime,
      convertedTime,
    );
    if (savedNewestTime < convertedTime) {
      newestTimestap = convertedTime;
    } else newestTimestap = savedNewestTime;
    return result;
  } catch (err) {
    console.log(err, 'get cached message SQL error');
    return false;
  }
};

const processQueue = async () => {
  if (messageQueue.length === 0) return;
  if (isProcessing) return;
  isProcessing = true;
  while (messageQueue.length > 0) {
    const { transactionsList, privateKey } = messageQueue.shift();
    try {
      await setPOSTransactions({
        transactionsList,
        privateKey,
      });
    } catch (err) {
      console.error('Error processing batch in queue:', err);
    }
  }

  isProcessing = false;
};
export const queuePOSTransactions = ({ transactionsList, privateKey }) => {
  messageQueue.push({
    transactionsList,
    privateKey,
  });
  if (messageQueue.length === 1) {
    processQueue();
  }
};

const setPOSTransactions = async ({
  transactionsList: incoming,
  privateKey,
}) => {
  const transactionsList =
    unsaved.privateKey === privateKey
      ? [...unsaved.list, ...incoming]
      : incoming;
  unsaved = { privateKey, list: [] };
  try {
    await ensurePOSDatabaseReady();
    // Start a database transaction for better performance
    await sqlLiteDB.execAsync('BEGIN TRANSACTION;');

    for (const newMessage of transactionsList) {
      // An unreadable record is skipped, or it would block every later one. A
      // write that fails is the database's fault: retry them all.
      let values;
      try {
        const decryptedMessage = decryptMessage(
          privateKey,
          process.env.BACKEND_PUB_KEY,
          newMessage.tx,
        );

        if (!decryptedMessage) continue;
        const parsedMessage = JSON.parse(decryptedMessage);
        values = [
          parsedMessage.tipAmountSats,
          parsedMessage.orderAmountSats,
          parsedMessage.serverName || '',
          parsedMessage.time,
          newMessage.dateAdded,
        ];
      } catch (err) {
        console.error('Skipping unreadable pos transaction', err);
        continue;
      }
      if (!values.every(v => typeof v === 'string' || Number.isFinite(v))) {
        continue;
      }
      await sqlLiteDB.runAsync(
        `INSERT OR IGNORE INTO ${POS_TRANSACTION_TABLE_NAME} (tipAmountSats, orderAmountSats, serverName, timestamp, dbDateAdded)
            VALUES (?, ?, ?, ?, ?);`,
        values,
      );
    }

    // Commit the transaction after all operations
    await sqlLiteDB.execAsync('COMMIT;');
    console.log('Bulk transactions processed successfully');
    return true;
  } catch (err) {
    unsaved.list = transactionsList;
    // Rollback the transaction in case of an error
    await sqlLiteDB.execAsync('ROLLBACK;');
    console.error(err, 'set transactions SQL error');
    return false;
  } finally {
    const newTimesatmp = transactionsList.reduce(
      (max, t) => (t.dateAdded > max ? t.dateAdded : max),
      0,
    );
    console.log(newTimesatmp, 'TIME BEING SET IN SET FUNCTION ');
    await setLocalStorageItem(
      POS_LAST_RECEIVED_TIME,
      JSON.stringify(newTimesatmp),
    );
    handleEventEmitterPost(
      pointOfSaleEventEmitter,
      POS_EVENT_UPDATE,
      'set pos transaction',
    );
  }
};
export const bulkUpdateDidPay = async dbDateAddedArray => {
  if (!dbDateAddedArray || dbDateAddedArray.length === 0) {
    console.log('No transactions to update.');
    return;
  }

  try {
    await ensurePOSDatabaseReady();
    // Generate placeholders for the query (?, ?, ?)
    const placeholders = dbDateAddedArray.map(() => '?').join(', ');

    await sqlLiteDB.runAsync(
      `UPDATE ${POS_TRANSACTION_TABLE_NAME} 
       SET didPay = 1 
       WHERE dbDateAdded IN (${placeholders});`,
      dbDateAddedArray,
    );

    console.log(
      `Updated ${dbDateAddedArray.length} transactions to didPay = 1`,
    );
    handleEventEmitterPost(
      pointOfSaleEventEmitter,
      POS_EVENT_UPDATE,
      'bulk updated did pay',
    );
  } catch (err) {
    console.error('Error updating transactions:', err);
  }
};

export const updateDidPayForSingleTx = async (didPaySetting, dbDateAdded) => {
  if (!dbDateAdded) {
    console.log('No transactions to update.');
    return;
  }
  try {
    await ensurePOSDatabaseReady();
    await sqlLiteDB.runAsync(
      `UPDATE ${POS_TRANSACTION_TABLE_NAME} 
       SET didPay = ?
       WHERE dbDateAdded = ?;`,
      [didPaySetting, dbDateAdded],
    );

    console.log(
      `Updated ${dbDateAdded} transactions to didPay = ${didPaySetting}`,
    );
    handleEventEmitterPost(
      pointOfSaleEventEmitter,
      POS_EVENT_UPDATE,
      'updated did pay for sinlge tx',
    );
  } catch (err) {
    console.error('Error updating transactions:', err);
  }
};

export const deleteEmployee = async employeeName => {
  try {
    await ensurePOSDatabaseReady();
    await sqlLiteDB.runAsync(
      `DELETE FROM ${POS_TRANSACTION_TABLE_NAME} WHERE LOWER(serverName) = LOWER(?);`,
      [employeeName],
    );

    console.log(`Deleted all messages for employee: ${employeeName}`);
    handleEventEmitterPost(
      pointOfSaleEventEmitter,
      POS_EVENT_UPDATE,
      'delted employee',
    );

    return true;
  } catch (error) {
    console.error('Error deleting messages:', error);
    return false;
  }
};

export const deletePOSTransactionsTable = async () => {
  try {
    await ensurePOSDatabaseReady();
    await sqlLiteDB.runAsync(
      `DROP TABLE IF EXISTS ${POS_TRANSACTION_TABLE_NAME};`,
    );
    console.log(`Table ${POS_TRANSACTION_TABLE_NAME} deleted successfully`);
  } catch (error) {
    console.error('Error deleting table:', error);
  }
};
