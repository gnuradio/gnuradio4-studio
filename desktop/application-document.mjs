import fs from 'node:fs/promises';
import path from 'node:path';

function publicArguments(doc) {
  const result = new Map();
  for (const variable of doc.metadata?.studio?.variables ?? []) {
    const { name, binding, argument } = variable;
    if (!argument) continue;
    if (binding.kind !== 'literal' || !['number', 'boolean', 'string'].includes(typeof binding.value) || result.has(name))
      throw Error('Application arguments must be uniquely named scalar literals. Check ' + name);
    if (typeof binding.value === 'number' && !Number.isFinite(binding.value)) throw Error('Invalid default for ' + name);
    result.set(name, variable);
  }
  return result;
}

function typedValue({ binding, name, argument }, text) {
  const type = typeof binding.value;
  let value = text;
  if (type === 'number') {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text)))
      throw Error(name + ' requires a finite number.');
    value = Number(text);
    if (value < argument.minimum || value > argument.maximum) throw Error(name + ' is outside its declared range.');
  } else if (type === 'boolean') {
    if (!['true', 'false'].includes(text)) throw Error(name + ' requires true or false.');
    value = text === 'true';
  } else if (type !== 'string') throw Error('Unsupported argument type for ' + name);
  if (argument.choices && !argument.choices.includes(value)) throw Error('Invalid choice for ' + name);
  return value;
}

// Operate on a private parse of the file. Never evaluate an argument as an expression.
export function configureApplication(content, options) {
  const doc = JSON.parse(content);
  if (doc.format !== 'gr4-studio.graph' || doc.version !== 2) throw Error('Open and save this graph as Studio version 2 first.');
  const inputs = publicArguments(doc);
  if (options.list) return [...inputs.values()].map(({ name, binding, argument }) =>
    ({ name, type: typeof binding.value, default: binding.value, ...argument }));
  for (const [name, text] of options.variables) {
    const input = inputs.get(name);
    if (!input) throw Error('Unknown application argument ' + name + '. Mark a literal in Variables as an app argument.');
    input.binding.value = typedValue(input, text);
  }
  if (options.workspace) {
    const boards = doc.metadata?.studio?.workspaces;
    const matches = boards?.boards?.filter(b => b.id === options.workspace || b.name === options.workspace);
    if (matches?.length !== 1) throw Error('Unknown or ambiguous workspace ' + options.workspace);
    boards.active = matches[0].id;
  }
  return JSON.stringify(doc);
}

export async function readLaunch(options) {
  const content = await fs.readFile(options.file, 'utf8');
  return {
    name: path.basename(options.file), application: options.application,
    content: options.application || options.list ? configureApplication(content, options) : content,
  };
}
