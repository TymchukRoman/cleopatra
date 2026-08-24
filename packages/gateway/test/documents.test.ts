import { describe, it, expect } from 'vitest';
import { deflateSync, deflateRawSync } from 'node:zlib';

import { readDocument } from '../src/mcp/documents.js';

/**
 * Reading the documents people actually keep (D-49).
 *
 * `workspace_read` handled `.txt` and nothing else, which is a narrow slice of
 * anyone's folder. A workspace whose answer to a PDF is "I cannot open that" is
 * one you route around.
 *
 * The fixtures here are built rather than checked in: a PDF assembled from a
 * deflated content stream is both smaller and more honest about what is being
 * tested than a binary blob nobody can read in a diff.
 */

// ---- fixtures ---------------------------------------------------------------

/** A minimal PDF with one deflated content stream. */
function pdf(...operators: string[]): Buffer {
  const stream = deflateSync(Buffer.from(operators.join('\n'), 'latin1'));
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 0 >>\nstream\n', 'latin1'),
    stream,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
}

/** A minimal zip holding one deflated entry. */
function zip(name: string, content: string): Buffer {
  const data = deflateRawSync(Buffer.from(content, 'utf8'));
  const nameBuf = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30);

  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);            // version
  header.writeUInt16LE(0, 6);             // flags
  header.writeUInt16LE(8, 8);             // deflate
  header.writeUInt32LE(0, 14);            // crc, unchecked by the reader
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(content.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);

  return Buffer.concat([header, nameBuf, data]);
}

const docx = (body: string): Buffer => zip('word/document.xml', body);

// ---- tests ------------------------------------------------------------------

describe('plain text shapes', () => {
  it('reads a text file', () => {
    const doc = readDocument(Buffer.from('hello there', 'utf8'), 'notes.txt');
    expect(doc.kind).toBe('text');
    expect(doc.text).toBe('hello there');
  });

  it('reads a csv as it stands', () => {
    const doc = readDocument(Buffer.from('a,b\n1,2', 'utf8'), 'data.csv');
    expect(doc.kind).toBe('csv');
    expect(doc.text).toContain('a,b');
  });

  it('pretty-prints json, because one long line is unreadable', () => {
    const doc = readDocument(Buffer.from('{"a":[1,2]}', 'utf8'), 'x.json');
    expect(doc.text).toContain('\n');
    expect(doc.text).toContain('"a"');
  });

  it('says so when the json is not json, rather than failing', () => {
    const doc = readDocument(Buffer.from('{oops', 'utf8'), 'x.json');
    expect(doc.text).toBe('{oops');
    expect(doc.note).toMatch(/not valid JSON/i);
  });

  it('refuses a binary file instead of returning a page of replacement characters', () => {
    /**
     * Handing a model U+FFFD by the thousand and letting it describe what it
     * thinks it sees is how a confident wrong answer gets built.
     */
    const binary = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x80, 0x81, 0x00, 0x03]);
    const doc = readDocument(binary, 'mystery.bin');
    expect(doc.text).toBe('');
    expect(doc.note).toMatch(/does not look like text/i);
  });
});

describe('pdf', () => {
  it('reads a Tj string', () => {
    const doc = readDocument(pdf('BT', '(Hello world) Tj', 'ET'), 'a.pdf');
    expect(doc.kind).toBe('pdf');
    expect(doc.text).toContain('Hello world');
  });

  it('reads a TJ array, joining its pieces', () => {
    const doc = readDocument(pdf('[(Invoice) -300 (Total)] TJ'), 'a.pdf');
    expect(doc.text).toContain('InvoiceTotal');
  });

  it('keeps a bracket that was escaped inside a string', () => {
    /**
     * The escape handling is load-bearing. A naive match on `\(([^)]*)\)`
     * splits `(a\)b)` and then desynchronises for the rest of the stream, so
     * everything after the first escaped bracket comes out as nonsense.
     */
    const doc = readDocument(pdf('(Total \\(net\\)) Tj', '(second line) Tj'), 'a.pdf');
    expect(doc.text).toContain('Total (net)');
    expect(doc.text).toContain('second line');
  });

  it('decodes octal escapes', () => {
    const doc = readDocument(pdf('(caf\\351) Tj'), 'a.pdf');
    expect(doc.text).toContain('café');
  });

  it('is recognised by its header even with the wrong extension', () => {
    expect(readDocument(pdf('(x) Tj'), 'invoice.doc').kind).toBe('pdf');
  });

  it('says a scan is a scan rather than returning nothing', () => {
    // No text operators at all — an image of a page.
    const doc = readDocument(pdf('q 612 0 0 792 0 0 cm /Im1 Do Q'), 'scan.pdf');
    expect(doc.text).toBe('');
    expect(doc.note).toMatch(/scan|no text/i);
  });

  it('does not throw on a corrupt file', () => {
    // An ordinary thing to find in a folder. A tool that dies takes the run with it.
    const doc = readDocument(Buffer.from('%PDF-1.4\nstream\n\x00\x01garbage', 'latin1'), 'bad.pdf');
    expect(doc.kind).toBe('pdf');
    expect(typeof doc.text).toBe('string');
  });
});

describe('docx', () => {
  it('reads the text out of a document', () => {
    const doc = readDocument(
      docx('<w:document><w:body><w:p><w:r><w:t>Dear Alexandria</w:t></w:r></w:p></w:body></w:document>'),
      'letter.docx',
    );
    expect(doc.kind).toBe('docx');
    expect(doc.text).toContain('Dear Alexandria');
  });

  it('keeps paragraphs apart', () => {
    const doc = readDocument(
      docx('<w:body><w:p><w:t>One</w:t></w:p><w:p><w:t>Two</w:t></w:p></w:body>'),
      'letter.docx',
    );
    expect(doc.text).toMatch(/One\s*\n\s*Two/);
  });

  it('turns tabs into tabs', () => {
    const doc = readDocument(docx('<w:p><w:t>a</w:t><w:tab/><w:t>b</w:t></w:p>'), 'x.docx');
    expect(doc.text).toContain('a\tb');
  });

  it('unescapes entities', () => {
    const doc = readDocument(docx('<w:p><w:t>Smith &amp; Sons</w:t></w:p>'), 'x.docx');
    expect(doc.text).toContain('Smith & Sons');
  });

  it('says so when there is no document part', () => {
    const doc = readDocument(zip('other.xml', '<x/>'), 'x.docx');
    expect(doc.text).toBe('');
    expect(doc.note).toMatch(/corrupt|no word/i);
  });

  it('does not mistake every zip for a docx', () => {
    // .xlsx is a zip too, and reading its sheets as Word XML produces nonsense.
    expect(readDocument(zip('xl/workbook.xml', '<x/>'), 'book.xlsx').kind).not.toBe('docx');
  });
});
