import assert from 'node:assert/strict';
import fs from 'node:fs';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
for(const panel of ['buildPanel','generatePanel','importPanel','codePanel'])assert(html.includes(`id="${panel}"`),`missing ${panel}`);
assert.match(html,/id="exportSchematicBtn"[^>]*>⇩ Export as \.bloxdschem<\/button><\/section><section id="generatePanel"/,'Build panel must close before Generate panel');
assert.match(html,/id="generatePanel"[\s\S]*?<\/section><section id="importPanel"/,'Generate and Import panels must be siblings');
assert.match(html,/id="importPanel"[\s\S]*?<\/section><section id="codePanel"/,'Import and Code panels must be siblings');
console.log('Builder panel structure smoke test passed.');
