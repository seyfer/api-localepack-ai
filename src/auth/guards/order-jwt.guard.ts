import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class OrderJwtGuard extends AuthGuard('jwt-anonymous') {
  canActivate(context: ExecutionContext) {
    return super.canActivate(context);
  }

  handleRequest<TUser = { orderUUID: string }>(
    err: Error | null,
    user: TUser | false,
    info: unknown,
    context: ExecutionContext,
  ): TUser {
    if (err || !user) {
      throw err || new UnauthorizedException();
    }

    const request = context.switchToHttp().getRequest();
    const paramUUID = request.params.uuid;
    const bodyUUID = request.body?.orderUUID;
    const tokenUUID = (user as unknown as { orderUUID: string }).orderUUID;

    // Verify token is scoped to the requested order
    const requestedUUID = paramUUID || bodyUUID;
    if (requestedUUID && requestedUUID !== tokenUUID) {
      throw new UnauthorizedException('TOKEN_NOT_AUTHORIZED');
    }

    request.orderUUID = tokenUUID;
    return user;
  }
}
