// A Branta `match` only vouches for the destinations it bound for this scan.
// Our parser can read a different payee from the same QR (e.g. a BIP-21
// `address=` query param overriding the path), so the thing we are about to
// pay must be one of them.
export function brantaMatchCoversPayable(result, payable) {
  const target = (payable ?? '').toLowerCase();
  if (!target) return false;
  return !!result?.matchedDestinations?.some(
    d => typeof d?.value === 'string' && d.value.toLowerCase() === target,
  );
}
