// HTML maxLength counts UTF-16 units and can truncate a paste before the
// API's limit, which counts code points after trimming.
export function exceedsTextLimit(value: string, limit: number) {
  const text = value.trim();
  return (
    text.length > limit &&
    (text.length > 2 * limit || Array.from(text).length > limit)
  );
}
