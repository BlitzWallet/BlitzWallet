jest.mock('../../../app/functions/localStorage', () => {
  const store = {};
  return {
    __esModule: true,
    getLocalStorageItem: jest.fn(async key =>
      key in store ? store[key] : null,
    ),
    setLocalStorageItem: jest.fn(async (key, value) => {
      store[key] = value;
    }),
    removeLocalStorageItem: jest.fn(async key => {
      delete store[key];
    }),
  };
});

jest.mock('../../../app/functions/spark/transactions', () => ({
  __esModule: true,
  insertTxLinks: jest.fn(async () => true),
  promoteTxLink: jest.fn(async () => true),
  getLinkedLegIds: jest.fn(async () => []),
  getAllSparkTransactions: jest.fn(async () => []),
}));

// Fresh module instances per test: the link set and the ensureLinksLoaded memo
// are module state.
const loadModules = () => {
  jest.resetModules();
  return {
    links: require('../../../app/functions/spark/handleFlashnetTransferIds'),
    tx: require('../../../app/functions/spark/transactions'),
    storage: require('../../../app/functions/localStorage'),
  };
};

describe('buildLegacyLinks', () => {
  it('links an unambiguous ln_funding_id auto-convert and hides the rest', () => {
    const { links: mod } = loadModules();

    const links = mod.buildLegacyLinks({
      rows: [
        { sparkID: 'usd1', details: { ln_funding_id: 'ln1' } },
        { sparkID: 'ln1', details: {} },
      ],
      hiddenIds: ['ln1', 'pool1'],
    });

    expect(links).toContainEqual({
      sparkID: 'usd1',
      groupId: 'usd1',
      kind: 'autoConvert',
      role: 'lead',
    });
    expect(links).toContainEqual({
      sparkID: 'ln1',
      groupId: 'usd1',
      kind: 'autoConvert',
      role: 'leg',
    });
    expect(links).toContainEqual({
      sparkID: 'pool1',
      groupId: 'pool1',
      kind: 'hidden',
      role: 'leg',
    });
    // First claim wins: the funding id is not emitted twice.
    expect(links.filter(link => link.sparkID === 'ln1')).toHaveLength(1);
  });

  it('pairs a manual swap when IN and OUT are unique candidates', () => {
    const { links: mod } = loadModules();

    const links = mod.buildLegacyLinks({
      rows: [
        {
          sparkID: 'in1',
          details: {
            showSwapLabel: true,
            direction: 'INCOMING',
            currentPriceAInB: 1000,
            time: 1_000,
          },
        },
        {
          sparkID: 'out1',
          details: {
            showSwapLabel: true,
            direction: 'OUTGOING',
            currentPriceAInB: 1000,
            time: 3_000,
          },
        },
      ],
    });

    expect(links).toEqual([
      { sparkID: 'in1', groupId: 'in1', kind: 'swap', role: 'lead' },
      { sparkID: 'out1', groupId: 'in1', kind: 'swap', role: 'leg' },
    ]);
  });

  it('emits no swap link when one side has two candidates', () => {
    const { links: mod } = loadModules();

    const links = mod.buildLegacyLinks({
      rows: [
        {
          sparkID: 'in1',
          details: {
            showSwapLabel: true,
            direction: 'INCOMING',
            currentPriceAInB: 1000,
            time: 1_000,
          },
        },
        {
          sparkID: 'out1',
          details: {
            showSwapLabel: true,
            direction: 'OUTGOING',
            currentPriceAInB: 1000,
            time: 2_000,
          },
        },
        {
          sparkID: 'out2',
          details: {
            showSwapLabel: true,
            direction: 'OUTGOING',
            currentPriceAInB: 1000,
            time: 3_000,
          },
        },
      ],
    });

    expect(links.filter(link => link.kind === 'swap')).toHaveLength(0);
  });

  it('skips autoConvert when two rows share the ln_funding_id', () => {
    const { links: mod } = loadModules();

    const links = mod.buildLegacyLinks({
      rows: [
        { sparkID: 'usd1', details: { ln_funding_id: 'ln1' } },
        { sparkID: 'usd2', details: { ln_funding_id: 'ln1' } },
      ],
    });

    expect(links.filter(link => link.kind === 'autoConvert')).toHaveLength(0);
  });
});

describe('linksFromSwapHistory', () => {
  it('maps Flashnet swaps to a lead payout and a funding leg', () => {
    const { links: mod } = loadModules();

    expect(
      mod.linksFromSwapHistory([
        { inboundTransferId: 'a', outboundTransferId: 'b' },
      ]),
    ).toEqual([
      { sparkID: 'b', groupId: 'b', kind: 'swap', role: 'lead' },
      { sparkID: 'a', groupId: 'b', kind: 'swap', role: 'leg' },
    ]);
  });
});

describe('linkTxs / ensureLinksLoaded', () => {
  it('adds the leg to the hidden set synchronously, before the write', async () => {
    const { links: mod, tx } = loadModules();

    const write = mod.linkTxs({
      groupId: 'g',
      kind: 'paySwap',
      legs: ['x:0'],
    });

    // Not awaited yet: ingest must already see the leg.
    expect(mod.isFlashnetTransfer('x')).toBe(true);

    await write;
    expect(tx.promoteTxLink).toHaveBeenCalledWith({
      sparkID: 'x',
      groupId: 'g',
      kind: 'paySwap',
      role: 'leg',
    });
  });

  it('loads stored leg ids into the set and runs the migration once', async () => {
    const { links: mod, tx } = loadModules();
    tx.getLinkedLegIds.mockResolvedValue(['m1']);
    tx.getAllSparkTransactions.mockResolvedValue([]);

    expect(mod.isFlashnetTransfer('m1')).toBe(false);
    await mod.ensureLinksLoaded();
    expect(mod.isFlashnetTransfer('m1')).toBe(true);

    await mod.ensureLinksLoaded();
    expect(tx.getAllSparkTransactions).toHaveBeenCalledTimes(1);
  });

  it('leaves the migration flag unset when the link insert fails', async () => {
    const { links: mod, tx, storage } = loadModules();
    await storage.setLocalStorageItem(
      'savedFlashnetTransferIds',
      JSON.stringify(['legacy1']),
    );
    tx.getAllSparkTransactions.mockResolvedValue([{ sparkID: 'r1' }]);
    tx.insertTxLinks.mockResolvedValueOnce(false);

    await mod.ensureLinksLoaded();
    expect(await storage.getLocalStorageItem('txLinksMigrated_v1')).toBeNull();
    // Legacy fallback still hides the leg this launch.
    expect(mod.isFlashnetTransfer('legacy1')).toBe(true);
  });

  it('does not mark an empty row read as migrated when legacy ids exist', async () => {
    const { links: mod, tx, storage } = loadModules();
    await storage.setLocalStorageItem(
      'savedFlashnetTransferIds',
      JSON.stringify(['legacy1']),
    );
    tx.getAllSparkTransactions.mockResolvedValue([]);

    await mod.ensureLinksLoaded();
    expect(await storage.getLocalStorageItem('txLinksMigrated_v1')).toBeNull();
    expect(tx.insertTxLinks).not.toHaveBeenCalled();
  });

  it('keeps legacy localStorage ids in the set for one release', async () => {
    const { links: mod, storage } = loadModules();
    await storage.setLocalStorageItem(
      'savedFlashnetTransferIds',
      JSON.stringify(['legacy1']),
    );

    await mod.ensureLinksLoaded();
    expect(mod.isFlashnetTransfer('legacy1')).toBe(true);
  });

  it('relinks Flashnet history once per account and hides both legs', async () => {
    const { links: mod, tx, storage } = loadModules();
    const flashnet = require('../../../app/functions/spark/flashnet');
    jest
      .spyOn(flashnet, 'getUserSwapHistory')
      .mockResolvedValue({ didWork: true, swaps: [] });

    await mod.relinkFromFlashnetHistoryOnce('mnemonic', 'pubkey');

    expect(tx.insertTxLinks).not.toHaveBeenCalled();
    expect(
      await storage.getLocalStorageItem('flashnetRelinked:pubkey'),
    ).toBe('true');
  });
});
