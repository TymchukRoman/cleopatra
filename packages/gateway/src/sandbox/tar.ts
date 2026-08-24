/**
 * A minimal USTAR writer.
 *
 * Docker's `putArchive` is the only way to place a file inside a container
 * without mounting a host directory, and it takes a tar stream. This writes one.
 *
 * Hand-rolled rather than pulled in, for two reasons. `tar-stream` is present in
 * the tree only as a transitive dependency of dockerode, so relying on it means
 * an unrelated upgrade can remove it — and Concerns §14 requires every dependency
 * to be pinned deliberately. And this needs to *write* flat files only: no
 * symlinks, no directories, no long-name extensions, no reading. That is a header
 * and some padding, which is much less code than the risk of a silent dependency
 * disappearing.
 *
 * The transport it replaced is worth recording. Inputs first went in on stdin,
 * which requires a hijacked (bidirectional) attach — and closing the write half
 * of a hijacked socket closes the read half with it, so the program's output
 * vanished. That failed as an empty result rather than an error, which is the
 * worst way for a transport to fail.
 */

const BLOCK = 512;

/** Octal, NUL-terminated, left-padded — the format every tar field uses. */
function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, '0') + '\0';
}

function header(name: string, size: number): Buffer {
  const buf = Buffer.alloc(BLOCK);

  // A name longer than 100 bytes needs the prefix field or a PAX extension.
  // Nothing here generates one — input names are validated to 40 characters —
  // so refusing is honest where truncating would silently write the wrong file.
  const nameBytes = Buffer.from(name, 'utf8');
  if (nameBytes.length > 100) throw new Error(`Path too long for a tar header: ${name}`);

  nameBytes.copy(buf, 0);
  buf.write(octal(0o644, 8), 100);        // mode
  buf.write(octal(10001, 8), 108);        // uid — the container's runtime user
  buf.write(octal(10001, 8), 116);        // gid
  buf.write(octal(size, 12), 124);
  buf.write(octal(Math.floor(Date.now() / 1000), 12), 136);
  buf.write('        ', 148);             // checksum field, spaces while summing
  buf.write('0', 156);                    // typeflag: a regular file
  buf.write('ustar\0', 257);
  buf.write('00', 263);

  let sum = 0;
  for (const byte of buf) sum += byte;
  // Six octal digits, a NUL, then a space. Written after the sum, over the
  // spaces that were counted in it.
  buf.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);

  return buf;
}

export interface TarEntry {
  /** Relative to the extraction path. No leading slash. */
  name: string;
  content: Buffer;
}

/** Builds a complete tar archive containing the given flat files. */
export function buildTar(entries: TarEntry[]): Buffer {
  const parts: Buffer[] = [];

  for (const entry of entries) {
    parts.push(header(entry.name, entry.content.length));
    parts.push(entry.content);

    const padding = (BLOCK - (entry.content.length % BLOCK)) % BLOCK;
    if (padding > 0) parts.push(Buffer.alloc(padding));
  }

  // Two zero blocks mark the end. Without them, tar reports an unexpected EOF.
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}
