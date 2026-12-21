// Runs first: check the Node.js version, and hide Node's "SQLite is experimental" notice.
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 5)) {
  console.error(`\n  Tengesa POS needs Node.js version 22.5 or newer. You have ${process.versions.node}.`);
  console.error('  Download the "LTS" version from https://nodejs.org and install it, then try again.\n');
  process.exit(1);
}
process.removeAllListeners('warning');
process.on('warning', (w) => { if (!String(w && w.message).includes('SQLite')) console.warn(`${w.name}: ${w.message}`); });
