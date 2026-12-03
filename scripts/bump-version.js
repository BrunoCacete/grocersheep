// Raises the app version before publishing, so phones never mix old and new files.
// GitHub Pages lets browsers keep files for 10 minutes; a new "?v=" in every file address
// (and a new service-worker cache name) makes them fetch the new version straight away.
// Usage: npm run release
const fs = require('fs');
const path = require('path');

const docs = path.join(__dirname, '..', 'docs');
const files = ['index.html', 'privacy.html', 'app.js', 'sw.js'].map((f) => path.join(docs, f));

const sw = fs.readFileSync(path.join(docs, 'sw.js'), 'utf8');
const current = Number((sw.match(/const VERSION = (\d+);/) || [])[1] || 0);
const next = current + 1;

for (const file of files) {
  let s = fs.readFileSync(file, 'utf8');
  s = s.replace(/\?v=\d+/g, `?v=${next}`).replace(/const VERSION = \d+;/, `const VERSION = ${next};`);
  fs.writeFileSync(file, s);
}
console.log(`GrocerSheep version ${current} → ${next}`);
