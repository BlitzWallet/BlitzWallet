jest.mock('react-native-webview', () => ({ WebView: () => null }));

import { buildSections } from '../../app/components/admin/homeComponents/contacts/expandedContactPage';

const DAY = 86400000;
const now = new Date(2026, 11, 29, 12).getTime();
const t = key => key;
const payment = i => ({
  timestamp: now - i,
  message: { uuid: `p${i}`, didSend: true },
});
const request = (i, extra) => ({
  timestamp: now - 5 * DAY - i,
  message: { uuid: `r${i}`, didSend: false, isRequest: true, isRedeemed: null },
  ...extra,
});
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const count = section => section.items.length;

test('an old unpaid request stays on top of any number of newer payments', () => {
  const messages = [...many(60, payment), request(0)];
  const { sections, hasMore } = buildSections(messages, 50, now, t);
  expect(sections[0].key).toBe('waiting');
  // The index is the place in the whole history, not in the section.
  expect(sections[0].items).toEqual([{ item: messages[60], index: 60 }]);
  expect(sections.slice(1).map(count)).toEqual([50]);
  expect(hasMore).toBe(true);
});

test('a higher limit reaches the rest, then there is no more', () => {
  const messages = [...many(60, payment), request(0)];
  const { sections, hasMore } = buildSections(messages, 100, now, t);
  expect(sections.slice(1).map(count)).toEqual([60]);
  expect(hasMore).toBe(false);
  expect(buildSections(many(50, payment), 50, now, t).hasMore).toBe(false);
});

test('unpaid requests have their own limit', () => {
  const messages = [...many(3, payment), ...many(60, request)];
  const { sections, hasMore } = buildSections(messages, 50, now, t);
  expect(sections.map(count)).toEqual([50, 3]);
  expect(hasMore).toBe(true);
});

test('a request I may already have paid is history, not waiting', () => {
  const { sections } = buildSections(
    [request(0, { payIntentId: 'x' })],
    50,
    now,
    t,
  );
  expect(sections.map(s => s.key)).not.toContain('waiting');
});
