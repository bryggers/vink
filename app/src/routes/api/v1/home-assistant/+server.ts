import type { RequestHandler } from './$types';
import { integration } from '#lib/server/ha_integration';

export const POST: RequestHandler = ({ request }) => integration.anfrage(request);
