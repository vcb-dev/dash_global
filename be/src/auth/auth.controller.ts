import {
  Controller,
  Get,
  Post,
  Req,
  Res,
  Query,
  Body,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'crypto';
import { ENV } from '../../lib/db';
import * as auth from '../../lib/auth';
import { FE_ORIGIN } from '../common/cors';
import { replyForAuthCookies } from '../common/auth-reply';

@Controller('auth')
export class AuthController {
  @Post('login')
  async login(@Body() body: Record<string, string>, @Res({ passthrough: true }) reply: FastifyReply) {
    if (!auth.passwordAuthEnabled()) {
      throw new BadRequestException({ error: 'Password login chưa cấu hình (AUTH_USERS)' });
    }
    const username = body?.username || body?.email || '';
    const password = body?.password || '';
    const user = auth.verifyPasswordLogin(username, password);
    if (!user) throw new UnauthorizedException({ error: 'Sai tài khoản hoặc mật khẩu' });
    auth.setSession(replyForAuthCookies(reply), user);
    return {
      ok: true,
      user: { email: user.email, name: user.name, username: user.username, projects: user.projects },
    };
  }

  @Get('google')
  google(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    if (!auth.googleEnabled()) {
      throw new BadRequestException({ error: 'Google OAuth chưa cấu hình' });
    }
    const state = crypto.randomBytes(16).toString('hex');
    reply.header(
      'Set-Cookie',
      `oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
    );
    return reply.redirect(auth.googleAuthUrl(state), 302);
  }

  @Get('google/callback')
  async googleCallback(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    try {
      const cookies = auth.parseCookies(req);
      if (!query.state || query.state !== cookies.oauth_state) {
        throw new BadRequestException('Invalid state');
      }
      const user = await auth.exchangeGoogleCode(query.code);
      if (!auth.isAllowed(user.email)) {
        throw new ForbiddenException(`Email ${user.email} không nằm trong ALLOWED_EMAILS`);
      }
      auth.setSession(replyForAuthCookies(reply), user);
      return reply.redirect(`${FE_ORIGIN}/`, 302);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof BadRequestException || e instanceof ForbiddenException) throw e;
      throw new InternalServerErrorException(msg);
    }
  }

  @Post('dev-login')
  devLogin(@Body() body: Record<string, string>, @Res({ passthrough: true }) reply: FastifyReply) {
    if (!auth.devLoginEnabled()) throw new ForbiddenException({ error: 'dev login off' });
    const email = body?.email || 'dev@local';
    if (!auth.isAllowed(email) && (ENV.ALLOWED_EMAILS || '').trim()) {
      throw new ForbiddenException({ error: 'email not allowed' });
    }
    auth.setSession(replyForAuthCookies(reply), { email, name: 'Dev User', picture: '' });
    return { ok: true };
  }

  @Post('logout')
  logoutPost(@Res({ passthrough: true }) reply: FastifyReply) {
    auth.clearSession(replyForAuthCookies(reply));
    return { ok: true };
  }

  @Get('logout')
  logoutGet(@Res() reply: FastifyReply) {
    auth.clearSession(replyForAuthCookies(reply));
    return reply.redirect(`${FE_ORIGIN}/`, 302);
  }
}