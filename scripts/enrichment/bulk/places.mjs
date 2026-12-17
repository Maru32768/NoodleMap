import { apiFromEnv } from './apply.mjs';

// Looks up Google Place IDs and GSI coordinates for shop queries.
const queries = process.argv.slice(2);
if (!queries.length) throw new Error('Usage: places.mjs "<shop name> <address>"...');
const api = apiFromEnv();
for (const query of queries) {
  const { suggestions } = await api.searchPlaces({ q: query });
  console.log(`## ${query}`);
  for (const s of suggestions.slice(0, 4)) console.log(' ', s.placeId, s.mainText, '|', s.secondaryText);
  const { candidates } = await api.geocodeAddress({ q: query });
  if (candidates[0]) console.log('  geocode:', JSON.stringify(candidates[0]));
}
