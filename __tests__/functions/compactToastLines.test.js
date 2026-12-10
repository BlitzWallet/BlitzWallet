import { linesFromHeight } from '../../app/screens/toast/compactLines';

describe('linesFromHeight', () => {
  it('counts lines at font scale 1', () => {
    expect(linesFromHeight(52)).toBe(1);
    expect(linesFromHeight(72)).toBe(2);
    expect(linesFromHeight(92)).toBe(3);
  });
  it('divides out the system font scale', () => {
    // one line at 1.3x is 26pt tall: 32 + 26 = 58, still one line
    expect(linesFromHeight(58, 1.3)).toBe(1);
    expect(linesFromHeight(84, 1.3)).toBe(2);
  });
});
