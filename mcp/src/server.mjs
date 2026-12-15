import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildAddShopPayload, buildPatchShopPayload, filterShops } from './shop-patch.mjs';

const shopLinkSchema = z.object({
  type: z.enum(['official', 'twitter', 'instagram', 'facebook', 'tabelog', 'reservation', 'other']),
  url: z.string().min(1).max(2048),
  label: z.string().max(100).optional(),
});

const temporaryClosureSchema = z.object({
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reopensOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const businessDaySchema = z.object({
  day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'holiday']),
  periods: z
    .array(
      z.object({
        opensAt: z.string().regex(/^\d{2}:\d{2}$/),
        closesAt: z.string().regex(/^\d{2}:\d{2}$/),
      }),
    )
    .max(4),
  closedWeeks: z.array(z.number().int().min(1).max(5)).optional(),
});

const businessHoursSchema = z.object({
  kind: z.enum(['weekly', 'irregular']),
  days: z.array(businessDaySchema).default([]),
  note: z.string().max(500).nullable().optional(),
  checkedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function jsonResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function errorResult(error) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: 'text', text: message }] };
}

async function wrap(fn) {
  try {
    return jsonResult(await fn());
  } catch (error) {
    return errorResult(error);
  }
}

export function createNoodleMapMcpServer(api) {
  const server = new McpServer({
    name: 'noodle-map-shops',
    version: '0.1.0',
  });
  // Serialize patch_shop per shopId inside this MCP process so concurrent tool calls cannot drop updates.
  const patchQueues = new Map();
  const serializeByShop = (shopId, fn) => {
    const previous = patchQueues.get(shopId) ?? Promise.resolve();
    const run = previous.then(fn);
    const tail = run.then(
      () => {},
      () => {},
    );
    const cleanup = tail.finally(() => {
      if (patchQueues.get(shopId) === cleanup) patchQueues.delete(shopId);
    });
    patchQueues.set(shopId, cleanup);
    return run;
  };

  server.registerTool(
    'search_shops',
    {
      description:
        'Search shops in NoodleMap by name/kana/address, category, closure status, or missing fields. Returns up to 100 matching shops.',
      inputSchema: {
        query: z.string().optional().describe('Substring matched against shop name, nameKana, and address.'),
        category: z.enum(['ramen', 'udon']).optional(),
        closedOnly: z.boolean().optional().describe('When true, return only shops with closedAt set.'),
        missingField: z
          .enum(['nameKana', 'openedAt', 'businessHours', 'links', 'tags', 'tabelog', 'twitter'])
          .optional()
          .describe('Return only shops missing this field (businessHours skips closed shops).'),
        limit: z.number().int().min(1).max(100).optional().describe('Max results to return (default 20).'),
      },
    },
    (args) =>
      wrap(async () => {
        const shops = await api.listShops();
        return filterShops(shops, args);
      }),
  );

  server.registerTool(
    'get_shop',
    {
      description: 'Fetch one NoodleMap shop by its UUID.',
      inputSchema: {
        shopId: z.string().uuid(),
      },
    },
    ({ shopId }) =>
      wrap(async () => {
        const shops = await api.listShops();
        const shop = shops.find((s) => s.id === shopId);
        if (!shop) throw new Error(`Shop not found: ${shopId}`);
        return shop;
      }),
  );

  server.registerTool(
    'list_tags',
    {
      description: 'List all available NoodleMap tag definitions (id, slug, label, category).',
      inputSchema: {},
    },
    () => wrap(async () => ({ tags: await api.listTags() })),
  );

  server.registerTool(
    'search_places',
    {
      description: 'Search Google Places via NoodleMap autocomplete to find a placeId before calling get_place_details and add_shop.',
      inputSchema: {
        query: z.string().min(1),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
      },
    },
    ({ query, lat, lng }) => wrap(() => api.searchPlaces({ q: query, lat, lng })),
  );

  server.registerTool(
    'get_place_details',
    {
      description: 'Fetch address, coordinates, and permanent-closure flag for a Google Place using the sessionToken from search_places.',
      inputSchema: {
        placeId: z.string().min(1).max(512),
        sessionToken: z.string().regex(/^[A-Za-z0-9_-]{1,36}$/),
      },
    },
    ({ placeId, sessionToken }) => wrap(() => api.getPlaceDetails({ placeId, sessionToken })),
  );

  server.registerTool(
    'add_shop',
    {
      description:
        'Register a new ramen or udon shop in NoodleMap. Normalizes links and nameKana and resolves tag slugs before saving.',
      inputSchema: {
        name: z.string().min(1).max(100),
        nameKana: z.string().max(100).optional(),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        address: z.string().min(1).max(300),
        category: z.enum(['ramen', 'udon']),
        openedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        closedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        temporaryClosure: temporaryClosureSchema.optional(),
        businessHours: businessHoursSchema.optional(),
        googlePlaceId: z.string().max(512).optional(),
        tagSlugs: z.array(z.string()).optional(),
        tagIds: z.array(z.string().uuid()).optional(),
        wishLevel: z.enum(['low', 'medium', 'high']).optional(),
        publicNote: z.string().max(2000).optional(),
        links: z.array(shopLinkSchema).max(10).optional(),
      },
    },
    (args) =>
      wrap(async () => {
        const allTags = await api.listTags();
        const payload = buildAddShopPayload(args, allTags);
        return api.addShop(payload);
      }),
  );

  server.registerTool(
    'patch_shop',
    {
      description:
        'Safely patch an existing shop without losing omitted fields. closedAt (often a placeholder date), businessHours, and temporaryClosure can be updated by default; clearing them or overwriting other populated fields requires allowOverwrite=true. For a shop that moved, pass address, lat, lng, and googlePlaceId together so the map pin and the Google Maps link follow. Category, wishLevel, and ratings are preserved.',
      inputSchema: {
        shopId: z.string().uuid(),
        name: z.string().min(1).max(100).optional(),
        nameKana: z.string().max(100).nullable().optional(),
        address: z.string().min(1).max(300).optional(),
        lat: z.number().min(-90).max(90).optional().describe('Requires lng.'),
        lng: z.number().min(-180).max(180).optional().describe('Requires lat.'),
        googlePlaceId: z.string().min(1).max(512).nullable().optional(),
        openedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        closedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        temporaryClosure: temporaryClosureSchema.nullable().optional(),
        businessHours: businessHoursSchema.nullable().optional(),
        publicNote: z.string().max(2000).nullable().optional(),
        addTagSlugs: z.array(z.string()).optional().describe('Append these tag slugs while keeping existing tags.'),
        replaceTagSlugs: z.array(z.string()).optional().describe('Replace all tags (requires allowOverwrite=true if tags exist).'),
        addLinks: z.array(shopLinkSchema).max(10).optional().describe('Append links while keeping existing links and deduplicating.'),
        replaceLinks: z.array(shopLinkSchema).max(10).optional().describe('Replace all links (requires allowOverwrite=true if links exist).'),
        allowOverwrite: z
          .boolean()
          .optional()
          .describe('Must be true to overwrite already-populated non-default fields or clear existing values.'),
      },
    },
    (args) =>
      wrap(() =>
        serializeByShop(args.shopId, async () => {
          const [shops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
          const current = shops.find((s) => s.id === args.shopId);
          if (!current) throw new Error(`Shop not found: ${args.shopId}`);
          const { payload, changes } = buildPatchShopPayload(current, args, allTags);
          if (changes.length === 0) {
            return { shopId: current.id, updated: false, changes: [] };
          }
          await api.updateShop(current.id, payload);
          return { shopId: current.id, updated: true, changes };
        }),
      ),
  );

  return server;
}
