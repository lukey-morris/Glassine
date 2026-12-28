// Where a scan's picture is. The address changes when an edit is saved, so pictures already on the page load again.
const saved = new Map();
// 2, as versions before editing told the browser to keep a picture without ever asking again.
const mark = (key) => `&v=2.${saved.get(key) || 0}`;

/** A scan's picture as edited, by its id. size: thumb, print or large. */
export const pic = (id, size = 'thumb') => `/api/files/${id}/preview?size=${size}${mark(id)}`;
/** The same by the file's path in the photos folder, for images that may not belong to a roll. */
export const picAt = (path, size = 'thumb') => `/api/fs/preview?size=${size}&path=${encodeURIComponent(path)}${mark(path)}`;
/** A scan as it was before any edit. */
export const original = (id, size) => `/api/files/${id}/preview?size=${size}&original=1`;
/** Changes with each edit saved to that scan. */
export const editCount = (id) => saved.get(id) || 0;
export const edited = (...keys) => keys.forEach((k) => saved.set(k, (saved.get(k) || 0) + 1));
