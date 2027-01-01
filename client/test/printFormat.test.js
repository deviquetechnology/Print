import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { relayoutPdf } from '../src/lib/printFormat.js';

const MM_TO_PT = 72 / 25.4;
const LETTER_SIZE = [215.9 * MM_TO_PT, 279.4 * MM_TO_PT];
const printSettings = { scale: 'fit', orientation: 'portrait', margin: 'none' };

async function makePdf() {
  const pdf = await PDFDocument.create();
  const contentPage = pdf.addPage([300, 400]);
  contentPage.drawText('Content');
  pdf.addPage([300, 400]);
  pdf.addPage([300, 400]);
  const finalPage = pdf.addPage([300, 400]);
  finalPage.drawText('Final page');
  return pdf.save();
}

test('relayoutPdf keeps blank pages and applies the selected paper size', async () => {
  const bytes = await makePdf();

  const result = await relayoutPdf(bytes, printSettings, 'Letter');
  const output = await PDFDocument.load(result.bytes);

  assert.equal(result.changed, true);
  assert.equal(output.getPageCount(), 4);
  for (const page of output.getPages()) {
    assert.deepEqual(page.getSize(), { width: LETTER_SIZE[0], height: LETTER_SIZE[1] });
  }
});

test('relayoutPdf applies layout to a page range containing only blank pages', async () => {
  const bytes = await makePdf();

  const result = await relayoutPdf(bytes, printSettings, 'Letter', '2-3');
  const output = await PDFDocument.load(result.bytes);

  assert.equal(result.changed, true);
  assert.equal(output.getPageCount(), 2);
  for (const page of output.getPages()) {
    assert.deepEqual(page.getSize(), { width: LETTER_SIZE[0], height: LETTER_SIZE[1] });
  }
});

test('relayoutPdf returns broken PDFs unchanged without a range and rejects out-of-document ranges', async () => {
  const brokenBytes = new Uint8Array([0, 1, 2]);
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await relayoutPdf(brokenBytes, printSettings, 'Letter');
    assert.equal(result.bytes, brokenBytes);
    assert.equal(result.changed, false);

    const pdf = await makePdf();
    await assert.rejects(
      relayoutPdf(pdf, printSettings, 'Letter', '99'),
      /Page Range Does Not Match Any Pages/,
    );
  } finally {
    console.error = originalError;
  }
});
