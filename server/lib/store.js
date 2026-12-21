// Tiny durable JSON store. Good for thousands of shops; swap for Postgres later if you grow huge.
import fs from 'node:fs';
import path from 'node:path';

export function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'db.json');
  const defaults = {
    shops: {},
    payments: {},
    vouchers: {},
    settings: {
      trialDays: 14,
      graceDays: 3,
      offlineDays: 7, // devices must reach the server at least this often, or they lock
      supportName: 'Tengesa Support',
      supportPhone: '',
      broadcast: '',
      plans: {
        starter: { name: 'Starter', price: 8, devices: 1, desc: '1 till / device' },
        business: { name: 'Business', price: 15, devices: 3, desc: 'Up to 3 tills / devices' },
        pro: { name: 'Pro', price: 25, devices: 10, desc: 'Up to 10 tills / devices' },
      },
      yearlyMonthsCharged: 10, // pay 10 months, get 12
    },
  };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const k of Object.keys(defaults)) if (!(k in data)) data[k] = defaults[k];
    data.settings = { ...defaults.settings, ...data.settings };
  } catch {
    data = structuredClone(defaults);
  }

  let timer = null;
  function flush() {
    timer = null;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file); // atomic replace
  }
  function save() {
    if (!timer) timer = setTimeout(flush, 50);
  }
  function backup() {
    const dir = path.join(dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const name = `db-${new Date().toISOString().slice(0, 10)}.json`;
    fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
    // keep last 30
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('db-')).sort();
    while (files.length > 30) fs.unlinkSync(path.join(dir, files.shift()));
  }
  process.on('exit', () => { if (timer) flush(); });
  return { data, save, flush, backup };
}
