import { readFileSync, writeFileSync } from 'node:fs';
import { importGraphText } from '../src/features/graph-document/model/import-graph';

try {
  const [input, output, extra] = process.argv.slice(2);
  if (!input || !output || extra) throw new Error('Usage: npm run migrate:graph -- old.gr4s new.gr4s');
  const { document: converted, upgraded } = importGraphText(readFileSync(input, 'utf8'));
  if (!upgraded) throw new Error('Expected a version 1 gr4-studio.graph document.');
  writeFileSync(output, JSON.stringify(converted, null, 2) + '\n', { flag: 'wx' });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
