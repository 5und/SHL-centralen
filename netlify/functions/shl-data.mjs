const BASE = 'https://www.shl.se/api';

async function getJSON(path) {
  const response = await fetch(`${BASE}${path}`, {
    headers: {
      accept: 'application/json, text/plain, */*',
      'user-agent': 'SHL-centralen/1.0 (supporter dashboard)',
      referer: 'https://www.shl.se/'
    }
  });
  if (!response.ok) throw new Error(`SHL API ${response.status} på ${path}`);
  return response.json();
}

function allObjects(root) {
  const out = [];
  const seen = new Set();
  function walk(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (!Array.isArray(value)) out.push(value);
    for (const child of Object.values(value)) walk(child);
  }
  walk(root);
  return out;
}

function field(obj, ...keys) {
  for (const key of keys) if (obj?.[key] !== undefined && obj?.[key] !== null) return obj[key];
  return null;
}

function codeOf(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.code || value.value || value.name || '';
  return '';
}

function resolveSeason(layout) {
  const candidates = allObjects(layout).filter(item => {
    const uuid = field(item, 'ssgtUuid', 'ssgt_uuid');
    const series = codeOf(field(item, 'seriesCode', 'series_code', 'series'));
    const gameType = codeOf(field(item, 'gameTypeCode', 'game_type_code', 'gameType', 'game_type'));
    const seriesUuid = field(item, 'seriesUuid', 'series_uuid');
    const isSHL = String(series).toUpperCase() === 'SHL' || seriesUuid === 'qQ9-bb0bzEWUk';
    const isRegular = /regular|grundserie/i.test(String(gameType));
    return Boolean(uuid && isSHL && isRegular);
  });
  if (!candidates.length) {
    // Layout-info has changed shape before; this fallback still requires an SHL season UUID.
    const fallback = allObjects(layout).filter(item => {
      const uuid = field(item, 'ssgtUuid', 'ssgt_uuid');
      const series = codeOf(field(item, 'seriesCode', 'series_code', 'series'));
      return Boolean(uuid && String(series).toUpperCase() === 'SHL');
    });
    if (!fallback.length) throw new Error('Hittade ingen aktiv SHL-serie i SHL:s säsongsregister.');
    fallback.sort((a, b) => Number(field(b, 'season', 'seasonEndYear', 'season_end_year') || 0) - Number(field(a, 'season', 'seasonEndYear', 'season_end_year') || 0));
    return fallback[0];
  }
  candidates.sort((a, b) => {
    const activeA = /active|current/i.test(String(field(a, 'state') || '')) ? 1 : 0;
    const activeB = /active|current/i.test(String(field(b, 'state') || '')) ? 1 : 0;
    if (activeA !== activeB) return activeB - activeA;
    return Number(field(b, 'season', 'seasonEndYear', 'season_end_year') || 0) - Number(field(a, 'season', 'seasonEndYear', 'season_end_year') || 0);
  });
  return candidates[0];
}

export const handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };
  try {
    const layout = await getJSON('/statistics-v2/layout-info');
    const selected = resolveSeason(layout);
    const ssgtUuid = field(selected, 'ssgtUuid', 'ssgt_uuid');
    const season = Number(field(selected, 'season', 'seasonEndYear', 'season_end_year'));
    if (!ssgtUuid || !Number.isFinite(season)) throw new Error('SHL:s säsongsregister saknar säsongs-ID eller säsongsår.');

    const [standingsResult, gamesResult, playersResult] = await Promise.allSettled([
      getJSON(`/gameday/team-standings/${encodeURIComponent(ssgtUuid)}`),
      getJSON(`/sports-v2/game-schedule?season=${season}&gameType=regular`),
      getJSON(`/statistics-v2/stats-info/players_summary?count=1000&season=${season}&gameType=regular`)
    ]);

    const failures = [];
    if (standingsResult.status === 'rejected') failures.push(`Tabell: ${standingsResult.reason?.message || 'okänt fel'}`);
    if (gamesResult.status === 'rejected') failures.push(`Matcher: ${gamesResult.reason?.message || 'okänt fel'}`);
    if (playersResult.status === 'rejected') failures.push(`Spelare: ${playersResult.reason?.message || 'okänt fel'}`);

    const payload = {
      season,
      ssgtUuid,
      standings: standingsResult.status === 'fulfilled' ? standingsResult.value : null,
      games: gamesResult.status === 'fulfilled' ? gamesResult.value : null,
      players: playersResult.status === 'fulfilled' ? playersResult.value : null,
      fetchedAt: new Date().toISOString(),
      warnings: failures
    };
    return {
      statusCode: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=120',
        'access-control-allow-origin': '*'
      },
      body: JSON.stringify(payload)
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify({ error: error?.message || 'Kunde inte hämta SHL-data.' })
    };
  }
};
