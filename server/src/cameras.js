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
