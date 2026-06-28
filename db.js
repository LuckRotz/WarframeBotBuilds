import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(__dirname, 'builds.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    UNIQUE(category, name)
  );
  CREATE TABLE IF NOT EXISTS builds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    category TEXT NOT NULL,
    item_name TEXT NOT NULL,
    build_name TEXT NOT NULL,
    image_url TEXT DEFAULT '',
    observations TEXT DEFAULT '',
    details TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, category, item_name, build_name)
  );
`);

const insertItem = db.prepare('INSERT OR IGNORE INTO items (category, name) VALUES (?, ?)');

const defaultItems = [
  ['warframe', 'Rhino'], ['warframe', 'Excalibur'], ['warframe', 'Volt'],
  ['warframe', 'Mag'], ['warframe', 'Loki'], ['warframe', 'Ash'],
  ['warframe', 'Trinity'], ['warframe', 'Nova'], ['warframe', 'Mesa'],
  ['warframe', 'Wukong'], ['warframe', 'Frost'], ['warframe', 'Saryn'],
  ['warframe', 'Nezha'], ['warframe', 'Garuda'], ['warframe', 'Octavia'],
  ['warframe', 'Wisp'], ['warframe', 'Gauss'], ['warframe', 'Xaku'],
  ['warframe', 'Hildryn'], ['warframe', 'Protea'], ['warframe', 'Nekros'],
  ['warframe', 'Harrow'], ['warframe', 'Baruuk'], ['warframe', 'Revenant'],
  ['warframe', 'Sevagoth'], ['warframe', 'Lavos'], ['warframe', 'Yareli'],
  ['warframe', 'Caliban'], ['warframe', 'Styanax'], ['warframe', 'Vorpuna'],
  ['warframe', 'Dante'], ['warframe', 'Qorvex'], ['warframe', 'Koumei'],
  ['warframe', 'Cyte-09'], ['warframe', 'Temple'],
  ['arma', 'Boltor'], ['arma', 'Braton'], ['arma', 'Soma'], ['arma', 'Tigris'],
  ['arma', 'Ignis'], ['arma', 'Rubico'], ['arma', 'Acceltra'], ['arma', 'Fulmin'],
  ['arma', 'Cedo'], ['arma', 'Phenmor'], ['arma', 'Nataruk'], ['arma', 'Kuva Bramma'],
  ['arma', 'Broken War'], ['arma', 'Nikana Prime'], ['arma', 'Galatine Prime'],
  ['arma', 'Redeemer Prime'], ['arma', 'Kronen Prime'], ['arma', 'Opticor'],
  ['arma', 'Amprex'], ['arma', 'Bubonico'], ['arma', 'Shedu'], ['arma', 'Arca Plasmor'],
  ['arma', 'Catchmoon'], ['arma', 'Zarr'], ['arma', 'Baza'], ['arma', 'Grakata'],
  ['arma', 'Stahlta'], ['arma', 'Trumna'], ['arma', 'Laetum'], ['arma', 'Torid'],
  ['arma', 'Burston Prime'], ['arma', 'Boar Prime'], ['arma', 'Strun Prime'],
  ['arma', 'Sobek'], ['arma', 'Dread'], ['arma', 'Paris Prime'],
  ['arma', 'Sporelacer'], ['arma', 'Epitaph'], ['arma', 'Tenet Cycron'],
  ['arma', 'Kuva Nukor'], ['arma', 'Glaive Prime'], ['arma', 'Xoris'],
  ['arma', 'Ceramic Dagger'],
  ['archwing', 'Odonata'], ['archwing', 'Amesha'], ['archwing', 'Elytron'],
  ['companero', 'Smeeta Kavat'], ['companero', 'Adarza Kavat'],
  ['companero', 'Panzer Vulpaphyla'], ['companero', 'Helios'],
  ['companero', 'Carrier'], ['companero', 'Djinn'], ['companero', 'Nautilus'],
  ['companero', 'Dethcube'], ['companero', 'Wyrm'], ['companero', 'Diriga'],
  ['companero', 'Huras Kubrow'], ['companero', 'Raksa Kubrow'],
  ['companero', 'Sahasa Kubrow'], ['companero', 'Chesa Kubrow'],
];

if (db.prepare('SELECT COUNT(*) as c FROM items').get().c === 0) {
  for (const [cat, name] of defaultItems) insertItem.run(cat, name);
}

// Migration: convert legacy plain URL to JSON array
const rows = db.prepare("SELECT id, image_url FROM builds WHERE image_url != '' AND image_url NOT LIKE '[%'").all();
for (const row of rows) {
  db.prepare('UPDATE builds SET image_url = ? WHERE id = ?').run(JSON.stringify([row.image_url]), row.id);
}

export function getItemsByCategory(category) {
  return db.prepare('SELECT * FROM items WHERE category = ? ORDER BY name').all(category);
}

export function addItemToCatalog(category, name) {
  try {
    insertItem.run(category, name);
    return { success: true };
  } catch {
    return { success: false, error: 'duplicate' };
  }
}

export function addBuild({ userId, userName, category, itemName, buildName, imageUrl, observations, details }) {
  const count = db.prepare(
    'SELECT COUNT(*) as c FROM builds WHERE user_id = ? AND category = ? AND item_name = ?'
  ).get(userId, category, itemName);
  if (count.c >= 10) return { success: false, error: 'limit' };
  try {
    const images = imageUrl ? JSON.stringify([imageUrl]) : '[]';
    const r = db.prepare(
      `INSERT INTO builds (user_id, user_name, category, item_name, build_name, image_url, observations, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(userId, userName, category, itemName, buildName, images, observations || '', details || '');
    return { success: true, buildId: r.lastInsertRowid };
  } catch (e) {
    if (e.message.includes('UNIQUE')) return { success: false, error: 'duplicate' };
    return { success: false, error: 'error' };
  }
}

export function getBuilds(userId, category, itemName) {
  return db.prepare(
    'SELECT * FROM builds WHERE user_id = ? AND category = ? AND item_name = ? ORDER BY created_at DESC'
  ).all(userId, category, itemName);
}

export function getBuildsByItem(category, itemName) {
  return db.prepare(
    'SELECT * FROM builds WHERE category = ? AND item_name = ? ORDER BY created_at DESC'
  ).all(category, itemName);
}

export function deleteBuild(id, userId) {
  const r = db.prepare('DELETE FROM builds WHERE id = ? AND user_id = ?').run(id, userId);
  return r.changes > 0;
}

export function searchBuilds(query) {
  return db.prepare(
    `SELECT * FROM builds WHERE build_name LIKE ? OR observations LIKE ? OR details LIKE ? OR item_name LIKE ?
     ORDER BY created_at DESC`
  ).all(`%${query}%`, `%${query}%`, `%${query}%`, `%${query}%`);
}

export function getBuildById(id) {
  return db.prepare('SELECT * FROM builds WHERE id = ?').get(id);
}

export function removeImageFromBuild(buildId, imageIdx) {
  const build = db.prepare('SELECT image_url FROM builds WHERE id = ?').get(buildId);
  if (!build) return false;
  const images = parseImageList(build.image_url);
  if (imageIdx < 0 || imageIdx >= images.length) return false;
  images.splice(imageIdx, 1);
  db.prepare('UPDATE builds SET image_url = ? WHERE id = ?').run(JSON.stringify(images), buildId);
  return true;
}

export function addImageToBuild(buildId, imageUrl) {
  const build = db.prepare('SELECT image_url FROM builds WHERE id = ?').get(buildId);
  if (!build) return false;
  const images = parseImageList(build.image_url);
  images.push(imageUrl);
  const r = db.prepare('UPDATE builds SET image_url = ? WHERE id = ?').run(JSON.stringify(images), buildId);
  return r.changes > 0;
}

export function getImageList(build) {
  return parseImageList(build.image_url);
}

function parseImageList(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [value];
  } catch {
    return [value];
  }
}

export function getCategoryCounts() {
  return db.prepare('SELECT category, COUNT(*) as c FROM items GROUP BY category').all();
}

export const CATEGORIES = ['warframe', 'arma', 'archwing', 'companero'];

export const CATEGORY_LABELS = {
  warframe: 'Warframe',
  arma: 'Arma',
  archwing: 'Archwing',
  companero: 'Compañero',
};
