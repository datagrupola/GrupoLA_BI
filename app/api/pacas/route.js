import { neon } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { sessionConfig, verifySessionToken } from '../../../lib/auth';
import { currentPeriodMexicoCity, validPeriod, summarizePacas } from '../../../lib/pacas.mjs';

export const dynamic = 'force-dynamic';
const json = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  if (!await verifySessionToken(request.cookies.get(sessionConfig.cookieName)?.value, process.env.SESSION_SECRET)) {
    return json({ error: 'Sesión requerida.' }, 401);
  }
  const period = new URL(request.url).searchParams.get('period') ?? currentPeriodMexicoCity();
  if (!validPeriod(period)) return json({ error: 'Mes inválido.' }, 400);
  try {
    const databaseUrl = process.env.PACAS_DATABASE_URL;
    if (!databaseUrl || decodeURIComponent(new URL(databaseUrl).pathname) !== '/pacas_operativo') throw new Error('Missing Pacas database configuration');
    const sql = neon(databaseUrl);
    const rows = await sql`
      WITH captures AS (
        SELECT d.capture_date, d.visits, coalesce(
          jsonb_agg(jsonb_build_object('brand', b.brand, 'prospects', b.prospects,
            'sales', b.sales::text, 'viralVideos', b.viral_videos, 'views', b.views) ORDER BY b.brand)
            FILTER (WHERE b.brand IS NOT NULL), '[]'::jsonb) AS brands
        FROM pacas_operativo.daily d LEFT JOIN pacas_operativo.brand_daily b USING (capture_date)
        WHERE d.capture_date >= ${period + '-01'}::date
          AND d.capture_date < ${period + '-01'}::date + interval '1 month'
        GROUP BY d.capture_date, d.visits
      )
      SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('date', capture_date::text, 'visits', visits, 'brands', brands)
        ORDER BY capture_date) FROM captures), '[]'::jsonb) AS daily,
        (SELECT target::text FROM pacas_operativo.monthly_target WHERE period_date = ${period + '-01'}::date) AS target
    `;
    return json(summarizePacas(period, rows[0].daily, rows[0].target));
  } catch {
    return json({ error: 'No se pudo consultar la captura de Pacas.' }, 500);
  }
}
