import { Body, Controller, Get, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'common/guards/accessToken.guard';
import { DeskTasksService } from './desk-tasks.service';

type AuthedRequest = { user?: { userId?: string; sub?: string } };

/** Journal « À faire »: today's desk jobs and their ticks. */
@Controller('desk-tasks')
@UseGuards(JwtAuthGuard)
export class DeskTasksController {
  constructor(private readonly desk: DeskTasksService) {}

  @Get()
  today(@Query('organizationId') organizationId?: string) {
    return this.desk.today(organizationId);
  }

  @Put('tick')
  tick(@Req() req: AuthedRequest, @Body() body: { key?: string; label?: string; done?: boolean; auto?: boolean }) {
    return this.desk.tick(req.user?.userId || req.user?.sub, body);
  }

  /** Directeur: { "labels": ["…"], "day": "AAAA-MM-JJ" } */
  @Post()
  add(@Body() body: { labels?: string[]; day?: string }) {
    const labels = Array.isArray(body.labels) ? body.labels.filter((l): l is string => typeof l === 'string') : [];
    return this.desk.addFromDirector(labels, /^\d{4}-\d{2}-\d{2}$/.test(body.day ?? '') ? body.day : undefined);
  }
}
