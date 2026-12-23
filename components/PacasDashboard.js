'use client';

import { useEffect, useState } from 'react';
import { currentPeriodMexicoCity } from '../lib/pacas.mjs';

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const integer = new Intl.NumberFormat('es-MX');
const pct = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });
const format = (value, formatter) => value === null || value === undefined ? 'No disponible' : formatter.format(value);

export default function PacasDashboard() {
  const [period, setPeriod] = useState(currentPeriodMexicoCity);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setData(null); setError('');
    if (!period) return;
    fetch('/api/pacas?period=' + encodeURIComponent(period), { cache: 'no-store' })
      .then(async response => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || response.redirected) throw new Error(payload.error || 'No se pudo consultar Pacas MX.');
        return payload;
      })
      .then(payload => { if (!cancelled) setData(payload); })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [period]);

  const current = data?.period === period ? data : null;
  return (
    <section className="pacas-operativo">
      <div className="pacas-operativo-header">
        <div><h1>Pacas MX</h1><p>Resumen mensual de capturas operativas</p></div>
        <label>Mes <input type="month" value={period} onChange={event => setPeriod(event.target.value)} /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      {period && !current && !error && <p role="status">Cargando capturas…</p>}
      {current && <>
        <p className="pacas-operativo-coverage">{current.daysReported === 0 ? 'Sin capturas en este mes.' : 'Días con captura: ' + current.daysReported}
          {' ' }Los indicadores incluyen solamente datos reportados.</p>
        <div className="pacas-operativo-cards">
          <Metric label="Venta reportada" value={format(current.totals.sales, money)} />
          <Metric label="Meta mensual global" value={format(current.target, money)} />
          <Metric label="Avance" value={current.progress === null ? 'No disponible' : pct.format(current.progress) + '%'} />
          <Metric label="Afluencia global" value={format(current.totals.visits, integer)} />
          <Metric label="Prospectos de WhatsApp" value={format(current.totals.prospects, integer)} />
          <Metric label="Videos virales" value={format(current.totals.viralVideos, integer)} />
          <Metric label="Vistas del día acumuladas" value={format(current.totals.views, integer)} />
        </div>
        <div className="pacas-operativo-table">
          <h2>Comparación por marca</h2>
          <p>La afluencia es global y no se atribuye a ninguna marca.</p>
          <div className="pacas-table-wrap">
            <table className="pacas-table">
              <thead><tr><th scope="col">Marca</th><th scope="col">Ventas</th><th scope="col">Prospectos WA</th>
                <th scope="col">Videos virales</th><th scope="col">Vistas</th></tr></thead>
              <tbody>{current.brands.map(row => <tr key={row.brand}><th scope="row">{row.brand}</th>
                <td>{format(row.sales, money)}</td><td>{format(row.prospects, integer)}</td>
                <td>{format(row.viralVideos, integer)}</td><td>{format(row.views, integer)}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </>}
    </section>
  );
}
function Metric({ label, value }) {
  return <article className="pacas-operativo-card"><span>{label}</span><strong>{value}</strong></article>;
}
