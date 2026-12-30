import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from 'common/guards/accessToken.guard';
import { requestIp } from '../mobile/wifi-presence';
import { CaisseHandoverService } from './caisse-handover.service';
import { StaffService } from './staff.service';
import { StaffShiftsService } from './staff-shifts.service';

type AuthedRequest = {
  user?: { userId?: string; sub?: string; role?: Role };
  staff?: { organizationId: string };
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
};

function actorOf(req: AuthedRequest) {
  return { userId: (req.user?.userId || req.user?.sub) as string, role: req.user?.role as Role };
}

@Controller('staff-shifts')
@ApiTags('staff')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
export class StaffShiftsController {
  constructor(
    private readonly shifts: StaffShiftsService,
    private readonly staff: StaffService,
    private readonly handovers: CaisseHandoverService,
  ) {}

  /** Staff screen heartbeat: starts the shift on the space Wi-Fi, returns hours (no money). */
  @Post('beat')
  beat(@Req() req: AuthedRequest) {
    if (!req.staff) return { onWifi: true, today: null, weekMinutes: 0, monthMinutes: 0 };
    return this.shifts.beat(actorOf(req).userId, req.staff.organizationId, requestIp(req));
  }

  @Get('board')
  async board(@Req() req: AuthedRequest, @Query('organizationId') organizationId: string) {
    await this.staff.assertOrgAdmin(actorOf(req), organizationId);
    return this.shifts.board(organizationId, actorOf(req).userId);
  }

  @Get()
  async list(
    @Req() req: AuthedRequest,
    @Query('organizationId') organizationId: string,
    @Query('page') page?: string,
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), organizationId);
    return this.shifts.list(organizationId, actorOf(req).userId, Number(page) || 1);
  }

  /** Caisses given back, newest first */
  @Get('caisse')
  async caisseList(
    @Req() req: AuthedRequest,
    @Query('organizationId') organizationId: string,
    @Query('page') page?: string,
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), organizationId);
    return this.handovers.list(organizationId, Number(page) || 1);
  }

  @Post('staff/:userId/caisse')
  async giveCaisse(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; amount: number },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.handovers.give(userId, body.organizationId, body.amount);
  }

  @Post('caisse/:id/collect')
  async collectCaisse(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { organizationId: string; counted: number; kept: number },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.handovers.collect(id, body.organizationId, actorOf(req).userId, body.counted, body.kept);
  }

  @Get('to-review')
  async toReview(@Req() req: AuthedRequest, @Query('organizationId') organizationId: string) {
    await this.staff.assertOrgAdmin(actorOf(req), organizationId);
    return this.shifts.toReview(organizationId);
  }

  @Post(':id/review')
  async review(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { organizationId: string; accept: boolean },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.review(id, body.organizationId, actorOf(req).userId, body.accept === true);
  }

  @Post(':id/end')
  async end(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { organizationId: string; endedAt?: string | null },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.end(id, body.organizationId, actorOf(req).userId, body.endedAt);
  }

  @Patch('staff/:userId/schedule')
  async schedule(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; workDays: number[] },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.setSchedule(userId, body.organizationId, body.workDays);
  }

  @Patch('staff/:userId/free-start')
  async freeStart(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; on: boolean },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.setFreeStart(userId, body.organizationId, body.on === true);
  }

  @Patch('staff/:userId/today')
  async today(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; open: boolean | null },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.setToday(userId, body.organizationId, body.open);
  }

  @Patch('staff/:userId/pay-rate')
  async payRate(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; payMode: string; payRate: number },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.setPay(userId, body.organizationId, actorOf(req).userId, body.payMode, body.payRate);
  }

  @Post('staff/:userId/pay')
  async pay(
    @Req() req: AuthedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: { organizationId: string; source?: string },
  ) {
    await this.staff.assertOrgAdmin(actorOf(req), body.organizationId);
    return this.shifts.pay(userId, body.organizationId, actorOf(req).userId, body.source);
  }
}
