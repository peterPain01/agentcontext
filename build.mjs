import { stripTypeScriptTypes } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('agentcontext.ts', import.meta.url), 'utf8');
const output = new URL('agentcontext.mjs', import.meta.url);
writeFileSync(output, stripTypeScriptTypes(source), { mode: 0o755 });
