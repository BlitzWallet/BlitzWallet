// A Branta `match` must not mark a payment verified when the payee we
// parsed is not one of the destinations Branta bound (BIP-21 address swap).
import { parseInput } from 'bitcoin-address-parser';
import { brantaMatchCoversPayable } from '../../../app/functions/branta/matchCoversPayable';

const MERCHANT = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const ATTACKER = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
const match = { status: 'match', matchedDestinations: [{ value: MERCHANT }] };

describe('brantaMatchCoversPayable', () => {
  it('rejects a BIP-21 address= override of the verified path', async () => {
    const input = await parseInput(
      `bitcoin:${MERCHANT}?branta_id=x&branta_secret=y&address=${ATTACKER}`,
    );
    expect(input.data.address).toBe(ATTACKER);
    expect(brantaMatchCoversPayable(match, input.data.address)).toBe(false);
  });

  it('accepts the bound destination, case-insensitively', () => {
    expect(brantaMatchCoversPayable(match, MERCHANT.toUpperCase())).toBe(true);
  });

  it('rejects missing payable or destinations', () => {
    expect(brantaMatchCoversPayable(match, undefined)).toBe(false);
    expect(brantaMatchCoversPayable({ status: 'match' }, MERCHANT)).toBe(false);
  });
});
