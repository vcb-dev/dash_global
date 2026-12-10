import { Controller, Get } from '@nestjs/common';

@Controller()
export class HealthController {
  @Get()
  root() {
    return { ok: true, service: 'dash-global-be' };
  }

  @Get('health')
  health() {
    return { ok: true, service: 'dash-global-be' };
  }
}