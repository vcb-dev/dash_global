import { ALLOWED_SCHEMAS, DEFAULT_SCHEMA } from '../../lib/db';
import { ALL_PROJECTS } from '../../lib/auth';

type SessionUser = {
  projects?: string[];
};

export function resolveProject(query: Record<string, string>, user: SessionUser | null): string {
  const req = String(query.project || '').trim().toLowerCase();
  const allowed =
    user && user.projects && user.projects.length ? user.projects : ALL_PROJECTS;
  if (req && allowed.includes(req) && ALLOWED_SCHEMAS.has(req)) return req;
  return allowed.includes(DEFAULT_SCHEMA) ? DEFAULT_SCHEMA : allowed[0] || DEFAULT_SCHEMA;
}