/**
 * Routing Rules Handler
 * CRUD operations for routing rules
 */

import { getRoutingRules, createRoutingRule, updateRoutingRule, deleteRoutingRule } from '../db';
import { jsonResponse, jsonError } from '../utils/response';

import type { Env, RoutingCondition } from '../types';

/**
 * Handle routing rule CRUD operations
 */
export async function handleRules(
  request: Request,
  env: Env,
  path: string,
  method: string,
  url: URL
): Promise<Response> {
  const parts = path.split('/').filter(Boolean);
  const ruleId = parts[1];
  const vendorId = url.searchParams.get('vendorId') || undefined;

  // GET /rules - List rules (optionally filtered by vendorId)
  if (!ruleId && method === 'GET') {
    const rules = await getRoutingRules(env.DB, vendorId);
    return jsonResponse({ rules, total: rules.length, vendorId });
  }

  // GET /rules/:id - Get single rule
  if (ruleId && method === 'GET') {
    const rules = await getRoutingRules(env.DB);
    const rule = rules.find((r) => r.id === ruleId);
    if (!rule) return jsonError(404, 'Rule not found');
    return jsonResponse({ rule });
  }

  // POST /rules - Create rule
  if (!ruleId && method === 'POST') {
    const body = await request.json() as {
      vendorId?: string;
      name: string;
      description?: string;
      condition: RoutingCondition;
      action: any;
      priority?: number;
    };

    if (!body.name || !body.condition || !body.action) {
      return jsonError(400, 'Missing required fields: name, condition, action');
    }

    const id = `rule_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    const rule = await createRoutingRule(env.DB, {
      id,
      vendorId: body.vendorId,
      name: body.name,
      description: body.description,
      condition: body.condition,
      action: body.action,
      priority: body.priority,
    });

    return jsonResponse({ rule }, 201);
  }

  // PATCH /rules/:id - Update rule
  if (ruleId && method === 'PATCH') {
    const body = await request.json() as any;

    const rule = await updateRoutingRule(env.DB, ruleId, body);
    if (!rule) return jsonError(404, 'Rule not found');

    return jsonResponse({ rule });
  }

  // DELETE /rules/:id - Delete rule
  if (ruleId && method === 'DELETE') {
    const deleted = await deleteRoutingRule(env.DB, ruleId);
    if (!deleted) return jsonError(404, 'Rule not found');
    return jsonResponse({ success: true, message: 'Rule deleted' });
  }

  return jsonError(405, 'Method not allowed');
}
