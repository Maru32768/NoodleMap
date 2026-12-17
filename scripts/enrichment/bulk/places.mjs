import { apiFromEnv } from './apply.mjs';

const PREFECTURE_ADDRESS = /(?:北海道|東京都|(?:京都|大阪)府|.{2,3}県).+/;

// Looks up Google Place IDs and GSI coordinates for shop queries.
const queries = process.argv.slice(2);
if (!queries.length) throw new Error('Usage: places.mjs "<shop name> <address>"...');
const api = apiFromEnv();
for (const query of queries) {
  const { suggestions } = await api.searchPlaces({ q: query });
  console.log(`## ${query}`);
  for (const s of suggestions.slice(0, 4)) console.log(' ', s.placeId, s.mainText, '|', s.secondaryText);
  const addressQuery = query.match(PREFECTURE_ADDRESS)?.[0] ?? query;
  const { candidates } = await api.geocodeAddress({ q: addressQuery });
  if (candidates[0]) console.log('  geocode:', JSON.stringify(candidates[0]));
  else console.log(`  geocode: (no match for ${addressQuery})`);
}
