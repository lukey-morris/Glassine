// Which camera shot which frame. A roll normally has one camera (film_roll.camera_id);
// if it moved between bodies, roll_camera says which camera took over from which frame.

export function cameraSegments(db, rollId) {
  return db.prepare(`SELECT rc.id, rc.camera_id, rc.start_frame, rc.loaded_on, c.name AS camera_name
    FROM roll_camera rc JOIN camera c ON c.id = rc.camera_id WHERE rc.roll_id = ? ORDER BY rc.start_frame`).all(rollId);
}

/** Camera id for a frame number, given the roll and its segments. */
export function cameraIdFor(roll, segments, number) {
  if (!segments.length) return roll.camera_id;
  let id = segments[0].camera_id;
  for (const s of segments) if (number != null && s.start_frame <= number) id = s.camera_id;
  return id;
}

/** Why a camera can't take another roll, or null. One with film backs always can. */
export function isFull(db, camera) {
  if (camera.backs) return null;
  const roll = db.prepare("SELECT code FROM film_roll WHERE camera_id = ? AND status = 'loaded'").get(camera.id);
  return roll ? `${camera.name} already has roll ${roll.code} loaded` : null;
}

/** The letter for the next film back: the one asked for if it's free, else the first that is. */
export function freeBack(used, want) {
  if (/^[A-Z]$/.test(want ?? '') && !used.includes(want)) return want;
  for (let i = 0; i < 26; i++) { const l = String.fromCharCode(65 + i); if (!used.includes(l)) return l; }
  return null;
}

/** Give a roll its film back, or take it away. Call it after anything that puts a roll in a camera or takes it out. */
export function settleBack(db, rollId, want) {
  const r = db.prepare('SELECT r.id, r.status, r.camera_id, r.back, c.backs FROM film_roll r LEFT JOIN camera c ON c.id = r.camera_id WHERE r.id = ?').get(rollId);
  if (!r || !['in_stock', 'loaded'].includes(r.status)) return; // a finished roll keeps the letter it had
  const used = db.prepare("SELECT back FROM film_roll WHERE camera_id = ? AND status = 'loaded' AND id <> ? AND back IS NOT NULL").pluck().all(r.camera_id, r.id);
  const back = r.status === 'loaded' && r.backs ? freeBack(used, want ?? r.back) : null;
  if (back !== r.back) db.prepare('UPDATE film_roll SET back = ? WHERE id = ?').run(back, r.id);
}
