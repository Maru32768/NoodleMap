import { apiFromEnv } from './apply.mjs';

// Looks shops up in Google Places, to tell a move from another spelling of the same address.
const queries = process.argv.slice(2);
if (!queries.length) throw new Error('Usage: places.mjs "<shop name> <address>"...');
const api = apiFromEnv();
for (const query of queries) {
  const { sessionToken, suggestions } = await api.searchPlaces({ q: query });
  console.log(`## ${query}`);
  for (const s of suggestions.slice(0, 4)) console.log(' ', s.placeId, s.mainText, '|', s.secondaryText);
  if (suggestions[0]) console.log('  first:', JSON.stringify(await api.getPlaceDetails({ placeId: suggestions[0].placeId, sessionToken })));
}
