import { Session } from '../../../session/domain/session';
import { User } from '../../../users/domain/user';

/**
 * Simplified JWT payload type for LocalePack.
 * Removed role since we don't use role-based auth for now.
 */
export type JwtPayloadType = Pick<User, 'id'> & {
  sessionId: Session['id'];
  iat: number;
  exp: number;
};
