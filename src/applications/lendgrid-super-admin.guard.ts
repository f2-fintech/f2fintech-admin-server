import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';

export function lendGridGraphqlUrl() {
  return process.env.LENDGRID_GRAPHQL_URL ||
    (process.env.NODE_ENV !== 'production' ? 'http://127.0.0.1:4000/graphql' : '');
}

@Injectable()
export class LendGridSuperAdminGuard implements CanActivate {
  constructor(private readonly http: HttpService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { authorization } = context.switchToHttp().getRequest().headers;
    if (!/^Bearer [^\s]+$/i.test(authorization ?? '')) throw new UnauthorizedException();

    // Let LendGrid verify the session, including revocation and the current account role.
    const endpoint = lendGridGraphqlUrl();
    if (!endpoint) throw new ServiceUnavailableException('LendGrid authentication is not configured');
    const { data } = await this.http.axiosRef.post(endpoint, {
      query: 'query VerifyLendGridAdmin { profile { role status } }',
    }, { headers: { Authorization: authorization }, timeout: 8000, maxRedirects: 0 })
      .catch(() => { throw new ServiceUnavailableException('Cannot verify LendGrid session'); });
    const profile = data?.data?.profile;
    if (data?.errors?.length || !profile) throw new UnauthorizedException();
    return profile.role === 'SUPER_ADMIN' && profile.status === 'ACTIVE';
  }
}
