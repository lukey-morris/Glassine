import { useState } from 'react';
import { get, post, patch } from './api.js';
import { useLoad, Modal, Fields, ErrorBox, clean } from './ui.jsx';

const OWN = 'own';
const NUMBERS = ['stock_id', 'red', 'green', 'blue', 'white', 'aperture', 'iso'];

export const recipeFields = (stocks) => [
  { k: 'name', label: 'Name', required: true, placeholder: 'e.g. Portra on the RGB light' },
  { k: 'stock_id', label: 'Film', gear: { kind: 'stocks', list: stocks, empty: 'Any film' } },
  { k: 'red', label: 'Red light', type: 'number', step: 'any' },
  { k: 'green', label: 'Green light', type: 'number', step: 'any' },
  { k: 'blue', label: 'Blue light', type: 'number', step: 'any' },
  { k: 'white', label: 'White light', type: 'number', step: 'any' },
  { k: 'camera', label: 'Scanning camera', placeholder: 'e.g. Fujifilm X-A3' },
  { k: 'lens', label: 'Scanning lens', placeholder: 'e.g. Micro-Nikkor 55mm f/2.8' },
  { k: 'aperture', label: 'Aperture (f/)', type: 'number', step: 'any' },
  { k: 'shutter', label: 'Shutter', placeholder: 'e.g. 1/60' },
  { k: 'iso', label: 'ISO', type: 'number' },
  { k: 'notes', label: 'Notes', type: 'textarea', wide: true },
];

/** Add or change a recipe. A new one starts from the camera and lens of the last one used. */
export function RecipeDialog({ recipe = {}, onClose, onSaved }) {
  const stocks = useLoad(() => get('/api/stocks'));
  const [v, setV] = useState(recipe);
  const [error, setError] = useState(null);
  const fields = recipeFields(stocks.data || []);
  const save = async (e) => {
    e.preventDefault(); e.stopPropagation(); // it can open from inside another form
    const body = clean(Object.fromEntries(fields.map((f) => [f.k, v[f.k]])), NUMBERS);
    try { onSaved(await (recipe.id ? patch(`/api/recipes/${recipe.id}`, body) : post('/api/recipes', body))); } catch (err) { setError(err); }
  };
  return (
    <Modal title={recipe.id ? 'Edit scan recipe' : 'New scan recipe'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Fields fields={fields} value={v} onChange={setV} />
        <ErrorBox error={error} />
        <button className="primary big" type="submit">Save recipe</button>
      </form>
    </Modal>
  );
}

/** Where to start a new recipe for this film. */
export const recipeStart = (list, stockId) => {
  const last = list[0];
  return { stock_id: stockId ?? '', camera: last?.camera, lens: last?.lens, aperture: last?.aperture, shutter: last?.shutter, iso: last?.iso };
};

/** The recipe to suggest for a film: the last one used with it, or the only kind that fits. */
export const suggestRecipe = (list, stockId) => list.find((r) => r.stock_id === stockId);

/**
 * Choose how a roll was scanned: a saved recipe, or a few words.
 * value: { scan_recipe_id, scan_setup }. suggest picks this film's recipe when nothing is set yet.
 */
export default function ScanSetup({ roll, value, onChange, suggest }) {
  const recipes = useLoad(async () => {
    const list = await get('/api/recipes', { cache: false });
    const fit = suggest && !value.scan_recipe_id && !value.scan_setup && suggestRecipe(list, roll.stock_id);
    if (fit) onChange({ scan_recipe_id: fit.id, scan_setup: fit.text });
    return list;
  }, [roll.id]);
  const [making, setMaking] = useState(false);
  const list = recipes.data || [];
  const mine = list.filter((r) => r.stock_id === roll.stock_id), rest = list.filter((r) => r.stock_id !== roll.stock_id);
  const option = (r) => <option key={r.id} value={r.id}>{r.name}{r.film && r.stock_id !== roll.stock_id ? ` (${r.film})` : ''}</option>;
  const pick = (r) => onChange({ scan_recipe_id: r.id, scan_setup: r.text });
  return (
    <div className="scan-setup wide">
      <label>Scan setup
        <select value={value.scan_recipe_id || OWN} onChange={(e) => (e.target.value === OWN ? onChange({ scan_recipe_id: null, scan_setup: '' }) : pick(list.find((r) => String(r.id) === e.target.value)))}>
          {mine.length > 0 && <optgroup label="For this film">{mine.map(option)}</optgroup>}
          {rest.length > 0 && <optgroup label={mine.length ? 'Other recipes' : 'Recipes'}>{rest.map(option)}</optgroup>}
          <option value={OWN}>In your own words</option>
        </select>
      </label>
      {value.scan_recipe_id
        ? <p className="muted small" style={{ margin: 0 }}>{value.scan_setup}</p>
        : <input aria-label="Scan setup in your own words" value={value.scan_setup || ''} placeholder="e.g. X-A3 + macro + RGB light" onChange={(e) => onChange({ scan_recipe_id: null, scan_setup: e.target.value })} />}
      <div><button type="button" className="linkish small" onClick={() => setMaking(true)}>Save a new recipe</button></div>
      {making && <RecipeDialog recipe={recipeStart(list, roll.stock_id)} onClose={() => setMaking(false)} onSaved={(r) => { setMaking(false); recipes.reload(); pick(r); }} />}
    </div>
  );
}
