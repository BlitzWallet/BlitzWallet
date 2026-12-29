/* eslint-env jest */
// Contributions are fetched "newer than the newest one saved", so whatever is
// saved must never leave an older one behind.
const mockSqlite = new (require('node:sqlite').DatabaseSync)(':memory:');
let mockFailAt = 0;
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => ({
    execAsync: async sql => mockSqlite.exec(sql),
    runAsync: async (sql, params = []) => mockSqlite.prepare(sql).run(...params),
    getAllAsync: async (sql, params = []) =>
      mockSqlite.prepare(sql).all(...params),
    getFirstAsync: async (sql, params = []) =>
      mockSqlite.prepare(sql).get(...params) ?? null,
    prepareAsync: async sql => ({
      executeAsync: async params => {
        if (--mockFailAt === 0) throw new Error('database is locked');
        mockSqlite.prepare(sql).run(...params);
      },
      finalizeAsync: async () => {},
    }),
  }),
}));

const storage = require('../../../app/functions/pools/poolsStorage');
const at = seconds => ({
  contributionId: `c${seconds}`,
  poolId: 'p',
  createdAt: { seconds, nanoseconds: 0 },
});
// As the server answers: newer than the cursor, newest first.
const sync = async server => {
  const { seconds } = await storage.getLatestContributionTimestamp('p');
  await storage.saveContributionsBatch(
    server.filter(c => c.createdAt.seconds > seconds),
  );
};
const saved = async () =>
  (await storage.getContributionsForPool('p')).map(c => c.contributionId);

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockFailAt = 0;
  await storage.initPoolDb();
  mockSqlite.exec('DELETE FROM contributionsTable;');
});

test('a save that stops midway is completed by the next sync', async () => {
  const server = [at(30), at(20), at(10)];
  mockFailAt = 2;
  await sync(server);
  await sync(server);
  expect(await saved()).toEqual(['c30', 'c20', 'c10']);
});

test('my own contribution does not hide older ones not downloaded yet', async () => {
  await storage.saveContributionLocal(at(30));
  await sync([at(30), at(20), at(10)]);
  expect(await saved()).toEqual(['c30', 'c20', 'c10']);
});

test('my own contribution is listed by its time before the server has it', async () => {
  await sync([at(20), at(10)]);
  await storage.saveContributionLocal(at(30));
  expect(await saved()).toEqual(['c30', 'c20', 'c10']);
});
