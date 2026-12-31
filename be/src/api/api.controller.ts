import { Controller, Get, Req, Query, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiService } from './api.service';

@Controller('api')
export class ApiController {
  constructor(private readonly api: ApiService) {}

  private async sendCached(
    pathname: string,
    query: Record<string, string>,
    req: FastifyRequest,
    reply: FastifyReply,
  ) {
    const { payload, maxAge } = await this.api.handlePayload(pathname, query, req);
    reply.header('Cache-Control', payload.refreshing ? 'no-store' : `private, max-age=${maxAge}`);
    reply.header('Vary', 'Accept-Encoding, Cookie');
    reply.type('application/json; charset=utf-8');
    if (payload.etag) {
      reply.header('ETag', payload.etag);
      if (req.headers['if-none-match'] === payload.etag) return reply.code(304).send();
    }
    const accept = String(req.headers['accept-encoding'] || '');
    const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
    if (enc && payload.json.length >= 1024) {
      const buf = await payload.encode(enc);
      reply.header('Content-Encoding', enc);
      return reply.send(buf);
    }
    return reply.send(payload.json);
  }

  @Get('me')
  me(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    // KHÔNG cache trạng thái đăng nhập: SPA gọi /api/me sau khi login trong 30s
    // sẽ bị trình duyệt trả bản cache cũ (authenticated:false) -> tưởng "không
    // lưu phiên". no-store buộc luôn hỏi lại server.
    reply.header('Cache-Control', 'no-store');
    return this.api.me(req);
  }

  @Get('overview')
  overview(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/overview', query, req, reply);
  }

  @Get('san-pham')
  sanPham(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/san-pham', query, req, reply);
  }

  @Get('ton-kho')
  tonKho(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/ton-kho', query, req, reply);
  }

  @Get('ton-kho-chitiet')
  tonKhoChiTiet(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/ton-kho-chitiet', query, req, reply);
  }

  @Get('hang-dang-ve')
  hangDangVe(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/hang-dang-ve', query, req, reply);
  }


  @Get('du-kien-nhap')
  duKienNhap(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/du-kien-nhap', query, req, reply);
  }

  @Get('dvkd')
  dvkd(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/dvkd', query, req, reply);
  }

  @Get('cross-sell')
  crossSell(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/cross-sell', query, req, reply);
  }

  @Get('hanh-dong')
  hanhDong(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/hanh-dong', query, req, reply);
  }

  @Get('tang-giam')
  tangGiam(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/tang-giam', query, req, reply);
  }

  @Get('so-gia')
  soGia(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/so-gia', query, req, reply);
  }

  @Get('phan-tich-dt')
  phanTichDt(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/phan-tich-dt', query, req, reply);
  }

  @Get('phan-tich-dt-kh')
  async phanTichDtKh(@Query() query: Record<string, string>, @Req() req: FastifyRequest) {
    const { body } = await this.api.handle('/api/phan-tich-dt-kh', query, req);
    return body;
  }

  @Get('day-ton-xau')
  dayTonXau(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/day-ton-xau', query, req, reply);
  }

  @Get('pheu-doanh-thu')
  pheuDoanhThu(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/pheu-doanh-thu', query, req, reply);
  }

  @Get('pheu-orders')
  async pheuOrders(@Query() query: Record<string, string>, @Req() req: FastifyRequest) {
    const { body } = await this.api.handle('/api/pheu-orders', query, req);
    return body;
  }

  @Get('spu-check')
  async spuCheck(@Query() query: Record<string, string>, @Req() req: FastifyRequest) {
    const { body } = await this.api.handle('/api/spu-check', query, req);
    return body;
  }

  @Get('spu-by-pk')
  async spuByPk(@Query() query: Record<string, string>, @Req() req: FastifyRequest) {
    const { body } = await this.api.handle('/api/spu-by-pk', query, req);
    return body;
  }

  @Get('filters')
  filters(
    @Query() query: Record<string, string>,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    return this.sendCached('/api/filters', query, req, reply);
  }
}