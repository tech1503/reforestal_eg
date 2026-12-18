/**
 * ADMIN-SYNC — lectura legible de respuestas de Co-Creación
 * (user_quest_responses.response_data).
 *
 * NUNCA se imprime el JSON crudo ({"0":["Si"],"1":{"2":100},...}): se extrae
 * primero el texto libre (las ideas reales del socio) y debajo, en píldoras
 * compactas, las elecciones / estrellas / sliders del resto de pasos,
 * cruzando con genesis_missions.steps (ui_type / question|title / options).
 *
 * Devuelve { texts: string[], pills: string[] } — ninguna cadena contiene
 * llaves { } crudas del JSON original.
 */
const stepAt = (steps, key) => {
  const i = Number(key);
  return Array.isArray(steps) && Number.isInteger(i) && steps[i] ? steps[i] : {};
};

export const formatCocreationResponse = (data, steps) => {
  if (data == null) return { texts: [], pills: [] };
  if (typeof data === 'string') return { texts: data.trim() ? [data] : [], pills: [] };
  if (typeof data !== 'object') return { texts: [String(data)], pills: [] };

  const texts = [];
  const pills = [];
  for (const [key, value] of Object.entries(data)) {
    const step = stepAt(steps, key);
    const label = step.question || step.title || `Paso ${Number(key) + 1}`;
    const options = Array.isArray(step.options) ? step.options.map(String) : null;
    const values = Array.isArray(value) ? value : [value];
    for (const val of values) {
      if (typeof val === 'string' && val.trim() && (!options || !options.includes(val))) {
        texts.push(val); // respuesta de texto libre real
      } else if (val && typeof val === 'object') {
        const inner = Object.entries(val).map(([k, v]) => `${Number(k) + 1}:${v}`).join(' / ');
        pills.push(`${label}: ${inner}`); // slider multi-valor, sin llaves
      } else {
        pills.push(`${label}: ${String(val)}`); // elección / estrella / slider
      }
    }
  }
  return { texts, pills };
};
