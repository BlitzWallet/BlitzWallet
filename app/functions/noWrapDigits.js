// Joins digit groups ("2 099 999") with no-break spaces so an amount inside a
// sentence never wraps mid-number. Display-only: formatters keep plain spaces.
// Only a space between two digits changes, so names and words still wrap.
export default function noWrapDigits(text) {
  return typeof text === 'string'
    ? text.replace(/(\d) (?=\d)/g, '$1\u00A0')
    : text;
}
