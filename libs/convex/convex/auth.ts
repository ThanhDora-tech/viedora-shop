import type { UserIdentity } from 'convex/server';
import { ConvexError } from 'convex/values';

type AuthContext = {
  auth: { getUserIdentity(): Promise<UserIdentity | null> };
};

export async function requireIdentity(ctx: AuthContext): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError({
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
  }
  return identity;
}

export async function requireUserId(ctx: AuthContext): Promise<string> {
  return (await requireIdentity(ctx)).subject;
}

function groupsOf(identity: UserIdentity): string[] {
  const claims = identity as UserIdentity & Record<string, unknown>;
  const rawGroups = claims['cognito:groups'] ?? claims['groups'];
  return Array.isArray(rawGroups)
    ? rawGroups.map(String)
    : typeof rawGroups === 'string'
      ? rawGroups.split(',').map((group) => group.trim())
      : [];
}

export async function requireAdmin(ctx: AuthContext): Promise<UserIdentity> {
  const identity = await requireIdentity(ctx);
  if (!groupsOf(identity).includes('ADMIN')) {
    throw new ConvexError({
      code: 'FORBIDDEN',
      message: 'Admin role required',
    });
  }
  return identity;
}

// Only trusted identity-provider claims can grant the project-owner role.
export async function isProjectOwner(ctx: AuthContext): Promise<boolean> {
  const identity = await requireAdmin(ctx);
  return groupsOf(identity).includes('OWNER');
}

export async function requireProjectOwner(ctx: AuthContext): Promise<void> {
  if (!(await isProjectOwner(ctx))) {
    throw new ConvexError({
      code: 'FORBIDDEN',
      message: 'Project owner required',
    });
  }
}
