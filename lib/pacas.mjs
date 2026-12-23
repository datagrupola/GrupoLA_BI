export const BRANDS = Object.freeze(['Pacas de León', 'Pacas de Moroleón', 'Súrtidora de Moroleón', 'Pacas y Pallets']);
export function currentPeriodMexicoCity(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return values.year + '-' + values.month;
}
export function validPeriod(period) {
  return typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && !period.startsWith('0000');
}
function integer(value) {
  if (value === null || value === '' || value === undefined || !/^\d+$/.test(String(value))) throw new Error('Incomplete Pacas data');
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid Pacas count');
  return count;
}
function cents(value) {
  if (value === null || value === '' || value === undefined || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error('Invalid Pacas sales');
  const [whole, fraction = ''] = String(value).split('.');
  return integer(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
const empty = () => ({ prospects: 0, sales: 0, viralVideos: 0, views: 0 });
export function summarizePacas(period, daily, targetValue) {
  if (!validPeriod(period) || !Array.isArray(daily)) throw new Error('Invalid Pacas period');
  const brands = BRANDS.map(brand => ({ brand, ...empty() }));
  let visits = 0;
  const seen = new Set();
  for (const row of daily) {
    if (typeof row.date !== 'string' || !row.date.startsWith(period + '-') || seen.has(row.date)) throw new Error('Invalid daily date');
    seen.add(row.date);
    visits += integer(row.visits);
    if (!Array.isArray(row.brands) || row.brands.length !== BRANDS.length) throw new Error('Incomplete brand capture');
    const byBrand = new Map(row.brands.map(value => [value.brand, value]));
    for (const line of brands) {
      const source = byBrand.get(line.brand);
      if (!source) throw new Error('Missing brand');
      for (const key of ['prospects','viralVideos','views']) line[key] += integer(source[key]);
      line.sales += cents(source.sales);
    }
  }
  const daysReported = daily.length;
  const totals = brands.reduce((total, row) => {
    for (const key of Object.keys(total)) total[key] += row[key];
    return total;
  }, empty());
  const target = targetValue === null || targetValue === undefined ? null : cents(targetValue);
  const available = daysReported > 0;
  const metrics = row => Object.fromEntries(Object.keys(empty()).map(key => [key, !available ? null : key === 'sales' ? row[key] / 100 : row[key]]));
  return {
    period, daysReported, totals: { ...metrics(totals), visits: available ? visits : null },
    target: target === null ? null : target / 100,
    progress: available && target > 0 ? totals.sales / target * 100 : null,
    brands: brands.map(row => ({ brand: row.brand, ...metrics(row) })),
  };
}
