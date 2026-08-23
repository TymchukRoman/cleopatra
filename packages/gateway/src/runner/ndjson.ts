/**
 * Splits a byte stream into complete NDJSON lines.
 *
 * The runner reads `claude --output-format stream-json` off a pipe, so chunk
 * boundaries land wherever the OS puts them — routinely mid-object, sometimes
 * mid-string. Anything after the last newline is held until the rest arrives.
 */
export function createNdjsonSplitter(): (chunk: string) => string[] {
  let buffer = '';

  return (chunk: string): string[] => {
    buffer += chunk;
    const parts = buffer.split('\n');
    // The tail is either an incomplete line or '' when the chunk ended cleanly.
    buffer = parts.pop() ?? '';
    return parts.map((line) => line.replace(/\r$/, '')).filter((line) => line.length > 0);
  };
}
