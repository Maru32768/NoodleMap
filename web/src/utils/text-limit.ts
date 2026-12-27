// Kotlin trims the four ASCII separators too. The saved venue name must match
// the name used to find existing records and to confirm a successful write.
function isMealSpace(char: string) {
  return char.trim() === "" || (char >= "\u001c" && char <= "\u001f");
}

export function trimMealText(value: string) {
  let start = 0;
  let end = value.length;
  while (start < end && isMealSpace(value[start])) {
    start++;
  }
  while (end > start && isMealSpace(value[end - 1])) {
    end--;
  }
  return value.slice(start, end);
}

export function exceedsMealTextLimit(value: string, limit: number) {
  return exceedsCodePointLimit(trimMealText(value), limit);
}

// HTML maxLength counts UTF-16 units and can truncate a paste before the
// API's limit, which counts code points after trimming.
export function exceedsTextLimit(value: string, limit: number) {
  return exceedsCodePointLimit(value.trim(), limit);
}

export function exceedsCodePointLimit(text: string, limit: number) {
  return (
    text.length > limit &&
    (text.length > 2 * limit || Array.from(text).length > limit)
  );
}
