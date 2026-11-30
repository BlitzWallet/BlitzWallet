// Web: no dust (see AmountDust.web.js). The hand-off is inert, so the review
// screens don't wait for a spread and the Sent screen fades in plainly.
export function setDustHandoff() {}

export function takeDustHandoff() {
  return null;
}

export function clearDustHandoff() {}

export async function waitForDustSpread() {}
