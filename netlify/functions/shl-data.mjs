const BASE = 'https://www.shl.se/api';

async function getJSON(path) {

  const response = await fetch(`${BASE}${path}`, {

    headers: {

      accept: 'application/json, text/plain, */*',

      'user-agent': 'Mozilla/5.0 SHL-centralen/1.0',

      referer: 'https://www.shl.se/'

    }

  });

  const text = await response.text();

  if (!response.ok) throw new Error(`SHL API ${response.status} på ${path}: ${text.slice(0, 250)}`);

  try {

    return JSON.parse(text);

  } catch {

    throw new Error(`SHL svarade inte med JSON på ${path}: ${text.slice(0, 150)}`);

  }

}

function firstObject(value) {

  if (Array.isArray(value)) {

    return value.find(x => x && typeof x === 'object' && !Array.isArray(x)) || null;

  }

  return value && typeof value === 'object' ? value : null;

}

function resolveCurrentSHLSeason(layout) {

  const root = firstObject(layout);

  const entries = root?.originalSeasonSeriesGameTypeTeams

    || root?.seasonSeriesGameTypeTeams

    || [];

  const candidates = entries.filter(x =>

    x?.ssgtUuid &&

    x?.series?.code === 'SHL' &&

    x?.gameType?.code === 'regular' &&

    /^\d{4}$/.test(String(x?.season?.code ?? ''))

  );

  if (!candidates.length) {

    throw new Error('SHL:s layout-info saknar en SHL-grundserie med ssgtUuid.');

  }

  candidates.sort((a, b) => {

    const activeA = a.state === 'active' ? 1 : 0;

    const activeB = b.state === 'active' ? 1 : 0;

    if (activeA !== activeB) return activeB - activeA;

    return Number(b.season.code) - Number(a.season.code);

  });

  const chosen = candidates[0];

  return {

    season: Number(chosen.season.code) + 1,

    seasonStart: String(chosen.season.code),

    seasonName: chosen.season.name || `${chosen.season.code}/${Number(chosen.season.code) + 1}`,

    ssgtUuid: chosen.ssgtUuid,

    seasonUuid: chosen.season.uuid,

    seriesUuid: chosen.series.uuid,

    gameTypeUuid: chosen.gameType.uuid,

    state: chosen.state || null

  };

}

export const handler = async () => {

  try {

    const layout = await getJSON('/statistics-v2/layout-info');

    const season = resolveCurrentSHLSeason(layout);

    const scheduleQuery = new URLSearchParams({

      seasonUuid: season.seasonUuid,

      seriesUuid: season.seriesUuid,

      gameTypeUuid: season.gameTypeUuid

    });

    const playersQuery = new URLSearchParams({

      ssgtUuid: season.ssgtUuid,

      count: '1000'

    });

    const tasks = await Promise.allSettled([

      getJSON(`/gameday/team-standings/${encodeURIComponent(season.ssgtUuid)}`),

      getJSON(`/sports-v2/game-schedule?${scheduleQuery}`),

      getJSON(`/statistics-v2/stats-info/players_summary?${playersQuery}`)

    ]);

    const names = ['standings', 'games', 'players'];

    const data = {};

    const warnings = [];

    tasks.forEach((result, i) => {

      if (result.status === 'fulfilled') {

        data[names[i]] = result.value;

      } else {

        data[names[i]] = null;

        warnings.push(`${names[i]}: ${result.reason?.message || 'okänt fel'}`);

      }

    });

    return {

      statusCode: warnings.length === 3 ? 502 : 200,

      headers: {

        'content-type': 'application/json; charset=utf-8',

        'cache-control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=120',

        'access-control-allow-origin': '*'

      },

      body: JSON.stringify({

        ...season,

        ...data,

        warnings,

        fetchedAt: new Date().toISOString()

      })

    };

  } catch (error) {

    return {

      statusCode: 502,

      headers: {

        'content-type': 'application/json; charset=utf-8',

        'cache-control': 'no-store'

      },

      body: JSON.stringify({

        error: error?.message || 'Kunde inte hämta SHL-data.'

      })

    };

  }

};
