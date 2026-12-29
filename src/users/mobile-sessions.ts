import { Body, Controller, ForbiddenException, Header, HttpCode, Injectable, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, Status } from './entities/user.entity';
import { UsersService } from './users.service';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const issue = () => randomBytes(32).toString('hex');
function sessionKey(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new UnauthorizedException();
  return digest(value);
}

@Injectable()
export class MobileSessions {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly service: UsersService,
    private readonly jwt: JwtService,
  ) { }

  private async active(id: number) {
    const user = await this.users.findOne({ where: { id, status: Status.ACTIVE } });
    if (!user) throw new UnauthorizedException();
    const binding = digest(JSON.stringify([user.email, user.password, user.role]));
    return { user, binding };
  }

  // Called only on successful credential/social authentication. An access
  // token alone cannot be exchanged for a new mobile session.
  async attach<T extends { access_token?: string | null }>(result: T, req: any): Promise<T> {
    if (!result.access_token || req?.headers?.['x-lendgrid-mobile'] !== '1' || !req.res) return result;
    const claims = this.jwt.verify(result.access_token);
    const { user, binding } = await this.active(claims.id);
    if (user.role !== claims.role || user.email !== claims.email) throw new UnauthorizedException();
    const raw = issue();
    await this.users.query('DELETE FROM mobile_sessions WHERE expires_at <= UTC_TIMESTAMP()', []);
    await this.users.query('INSERT INTO mobile_sessions (digest, user_id, binding, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 DAY))', [digest(raw), user.id, binding]);
    req.res.setHeader('Cache-Control', 'no-store');
    req.res.setHeader('X-Mobile-Refresh', raw);
    return result;
  }

  async rotate(value: unknown) {
    const key = sessionKey(value);
    const [record] = await this.users.query('SELECT user_id AS userId, binding FROM mobile_sessions WHERE digest = ? AND expires_at > UTC_TIMESTAMP()', [key]);
    if (!record) throw new UnauthorizedException();
    const { user, binding } = await this.active(record.userId);
    if (binding !== record.binding) throw new UnauthorizedException();
    if (String(user.designation || '').trim().toLowerCase() === 'sourcer') {
      await this.users.query('DELETE FROM mobile_sessions WHERE digest = ?', [key]);
      throw new ForbiddenException(
        'You are a sourcer, try login with partner login.',
      );
    }
    const result = await this.service.issueLogin(user);
    const next = issue();
    const updated = await this.users.query('UPDATE mobile_sessions SET digest = ?, expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 DAY) WHERE digest = ? AND expires_at > UTC_TIMESTAMP()', [digest(next), key]);
    if (updated.affectedRows !== 1) throw new UnauthorizedException();
    return { access_token: result.access_token, refresh_token: next };
  }

  async revoke(value: unknown) {
    const key = sessionKey(value);
    await this.users.query('DELETE FROM mobile_sessions WHERE digest = ?', [key]);
  }
}

@Controller('api/v1/mobile-session')
export class MobileSessionController {
  constructor(private readonly sessions: MobileSessions) { }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  refresh(@Body('refresh_token') token: string) { return this.sessions.rotate(token); }

  @Post('logout')
  @HttpCode(204)
  logout(@Body('refresh_token') token: string) { return this.sessions.revoke(token); }
}
