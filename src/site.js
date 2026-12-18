// The site between sessions: the ground, the road's debris, the pad's heap and
// tally, and the machines are kept in the browser's own database, and are
// loaded back when the game is opened again.
//
// IndexedDB rather than localStorage: the ground alone is a quarter of a
// megabyte of heights, which localStorage would refuse or slow down, and every
// store is written in one transaction, so a save is never half a site. The
// ground and the work on it are kept apart, because the machines are parked
// and driven far more often than the ground is dug — the small site is
// written every few seconds, the ground only once it has been cut.

const DATABASE = 'dirt-village';
const GROUND = 'ground';
const SITE = 'site';
const KEY = 'valley';

// The shape of a saved site. It rises when the record changes shape, and a
// site saved by an older build is left alone rather than read into a game
// that would put the ground in the wrong place.
export const SITE_VERSION = 1;

let database = null;
let opening = null;

function openDatabase() {
  if (database) return Promise.resolve(database);
  if (opening) return opening;
  if (!window.indexedDB) return Promise.resolve(null);

  opening = new Promise((resolve) => {
    const request = window.indexedDB.open(DATABASE, 1);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(GROUND)) db.createObjectStore(GROUND);
      if (!db.objectStoreNames.contains(SITE)) db.createObjectStore(SITE);
    };

    request.onsuccess = () => {
      database = request.result;
      opening = null;
      resolve(database);
    };

    // A browser that will not give a database, or a private window that
    // throws one away, leaves the game running without a site kept.
    request.onerror = () => {
      opening = null;
      resolve(null);
    };
  });

  return opening;
}

function readStore(db, store) {
  return new Promise((resolve) => {
    try {
      const request = db.transaction(store, 'readonly').objectStore(store).get(KEY);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/// The site as it was left, or null for a fresh valley. A ground written by
/// a build that lays the site out differently is left alone rather than read
/// into a game that would put it in the wrong place.
export async function loadSite() {
  const db = await openDatabase();
  if (!db) return null;

  const [ground, site] = await Promise.all([readStore(db, GROUND), readStore(db, SITE)]);
  if (ground && ground.version !== SITE_VERSION) return null;
  if (site && site.version !== SITE_VERSION) return null;
  if (!ground && !site) return null;

  return { ground, site };
}

/// Keeps the ground as it is: the heights, the turned-over dirt, the packed
/// and paved ground and the loads tipped on it.
export function saveGround(ground) {
  write(GROUND, { ...ground, version: SITE_VERSION });
}

/// Keeps everything standing on the ground: the debris and the piles that
/// replaced it, the pad's heap and tally, and where each machine was left.
export function saveSite(site) {
  write(SITE, { ...site, version: SITE_VERSION });
}

/// Writes one store out quietly: nothing waits for it and nothing stops
/// while it happens, so the player can keep working as the site is kept. A
/// database that refuses the write leaves the game running as it is.
function write(store, record) {
  openDatabase().then((db) => {
    if (!db) return;

    try {
      db.transaction(store, 'readwrite').objectStore(store).put(record, KEY);
    } catch {
      // A save that cannot be written is a site that starts fresh; the game
      // carries on either way.
    }
  });
}
