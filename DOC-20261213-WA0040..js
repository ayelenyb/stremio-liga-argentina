const { addonBuilder, serveHTTP } = require('stremio-addon-sdk');

// Datos de partidos: TheSportsDB (API gratuita). 4406 = Primera División de Argentina.
const API = 'https://www.thesportsdb.com/api/v1/json/3';
const LEAGUE_ID = 4406;
const PREFIX = 'ligaarg:';
const TTL_MS = 10 * 60 * 1000;

const manifest = {
  id: 'org.ligaarg.fixture',
  version: '1.0.0',
  name: 'Liga Argentina: Fixture y Resúmenes',
  description:
    'Próximos partidos y resultados de la Liga Profesional, con accesos directos a las plataformas oficiales y a los resúmenes en YouTube.',
  resources: ['catalog', 'meta', 'stream'],
  types: ['movie'],
  idPrefixes: [PREFIX],
  catalogs: [
    { type: 'movie', id: 'proximos', name: 'Liga Argentina: Próximos' },
    { type: 'movie', id: 'resultados', name: 'Liga Argentina: Resultados' }
  ]
};

const builder = new addonBuilder(manifest);

// ---------- Datos con caché simple ----------
const cache = new Map();

async function getEvents(kind) {
  const hit = cache.get(kind);
  if (hit && Date.now() - hit.t < TTL_MS) return hit.data;

  const endpoint = kind === 'proximos' ? 'eventsnextleague.php' : 'eventspastleague.php';
  const res = await fetch(`${API}/${endpoint}?id=${LEAGUE_ID}`);
  if (!res.ok) throw new Error(`TheSportsDB respondió ${res.status}`);
  const json = await res.json();
  const data = json.events || [];
  cache.set(kind, { t: Date.now(), data });
  return data;
}

async function findEvent(idEvent) {
  for (const kind of ['proximos', 'resultados']) {
    const found = (await getEvents(kind)).find(e => e.idEvent === idEvent);
    if (found) return found;
  }
  return null;
}

// ---------- Helpers ----------
function kickoff(ev) {
  const iso = ev.strTimestamp || `${ev.dateEvent}T${ev.strTime || '00:00:00'}`;
  const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z'); // la API entrega UTC
  return isNaN(d) ? null : d;
}

function whenAR(ev) {
  const d = kickoff(ev);
  if (!d) return ev.dateEvent || 'Fecha a confirmar';
  return d.toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }) + ' (hora AR)';
}

function title(ev) {
  const played = ev.intHomeScore !== null && ev.intHomeScore !== undefined && ev.intHomeScore !== '';
  return played
    ? `${ev.strHomeTeam} ${ev.intHomeScore} - ${ev.intAwayScore} ${ev.strAwayTeam}`
    : `${ev.strHomeTeam} vs ${ev.strAwayTeam}`;
}

function toMeta(ev) {
  const lines = [
    whenAR(ev),
    ev.intRound ? `Fecha ${ev.intRound}` : null,
    ev.strSeason ? `Temporada ${ev.strSeason}` : null,
    ev.strVenue ? `Estadio: ${ev.strVenue}` : null,
    'Los derechos de TV son de ESPN Premium (Disney+) y TNT Sports (Max). Revisá cuál lo pasa.'
  ].filter(Boolean);

  return {
    id: PREFIX + ev.idEvent,
    type: 'movie',
    name: title(ev),
    poster: ev.strPoster || ev.strThumb || ev.strHomeTeamBadge || undefined,
    background: ev.strThumb || undefined,
    posterShape: 'poster',
    description: lines.join('\n')
  };
}

// ---------- Handlers ----------
builder.defineCatalogHandler(async ({ type, id }) => {
  if (type !== 'movie' || !['proximos', 'resultados'].includes(id)) return { metas: [] };
  try {
    const events = await getEvents(id);
    // Resultados: los más recientes primero
    const sorted = id === 'resultados' ? [...events].reverse() : events;
    return { metas: sorted.map(toMeta), cacheMaxAge: 600 };
  } catch (err) {
    console.error('Catálogo:', err.message);
    return { metas: [] };
  }
});

builder.defineMetaHandler(async ({ id }) => {
  if (!id.startsWith(PREFIX)) return { meta: null };
  try {
    const ev = await findEvent(id.slice(PREFIX.length));
    return { meta: ev ? toMeta(ev) : null, cacheMaxAge: 600 };
  } catch (err) {
    console.error('Meta:', err.message);
    return { meta: null };
  }
});

builder.defineStreamHandler(async ({ id }) => {
  if (!id.startsWith(PREFIX)) return { streams: [] };
  try {
    const ev = await findEvent(id.slice(PREFIX.length));
    if (!ev) return { streams: [] };

    const q = encodeURIComponent(`${ev.strHomeTeam} ${ev.strAwayTeam} resumen Liga Profesional`);
    const streams = [
      { name: 'Resumen', title: 'Buscar resumen en YouTube', externalUrl: `https://www.youtube.com/results?search_query=${q}` },
      { name: 'ESPN Premium', title: 'Ver en Disney+ (si lo pasa ESPN)', externalUrl: 'https://www.disneyplus.com' },
      { name: 'TNT Sports', title: 'Ver en Max / TNT Sports GO (si lo pasa TNT)', externalUrl: 'https://www.max.com' }
    ];
    return { streams, cacheMaxAge: 600 };
  } catch (err) {
    console.error('Stream:', err.message);
    return { streams: [] };
  }
});

serveHTTP(builder.getInterface(), { port: process.env.PORT || 7000 });
console.log('Addon listo: http://127.0.0.1:' + (process.env.PORT || 7000) + '/manifest.json');
