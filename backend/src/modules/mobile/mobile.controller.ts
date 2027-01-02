import { Public } from 'common/decorator/access.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../common/guards/accessToken.guard';
import { VisitRequestStatus } from '@prisma/client';
import { MobileService } from './mobile.service';
import {
  BookSpaceDto,
  CheckoutSessionDto,
  ClaimSeatDto,
  CreateCommunityMessageDto,
  CreateMobileOrderDto,
  CreateStaffMessageDto,
  CreateVisitRequestDto,
  FixSessionTariffDto,
  StartAutoSessionDto,
  MobileLoginDto,
  MobileRegisterDto,
  QuickCheckInDto,
  QuickRegisterDto,
  ScanInDto,
  StartDaySessionDto,
  StartSubscriptionDto,
  UpdateMobileOrderDto,
  UpdateMobileProfileDto,
  MoveSeatDto,
  AwardPointsDto,
  ClaimPendingPointsDto,
  AdjustPointsDto,
  RedeemVisitPointsDto,
} from './dtos/mobile.dto';
import { PriceService } from '../price/price.service';
import { requestIp } from './wifi-presence';
import { ScanCodeService } from './scan-code.service';

@Controller('mobile')
@ApiTags('mobile')
export class MobileController {
  constructor(
    private readonly mobileService: MobileService,
    private readonly priceService: PriceService,
    private readonly scanCodes: ScanCodeService,
  ) {}

  @Post('auth/register')
  @Public()
  register(@Body() dto: MobileRegisterDto) {
    return this.mobileService.register(dto);
  }

  @Post('auth/login')
  @Public()
  login(@Body() dto: MobileLoginDto) {
    return this.mobileService.login(dto);
  }

  @Post('auth/pin-login')
  @Public()
  pinLogin(@Body() body: { phone: string; pin: string; orgSlug?: string }) {
    return this.mobileService.loginWithPin(body);
  }

  @Post('auth/set-pin')
  @Public()
  setPin(@Headers('authorization') auth: string | undefined, @Body() body: { memberId: string; pin: string }) {
    return this.mobileService.setOwnPin(auth, body);
  }

  @Post('auth/renew')
  @Public()
  renew(@Headers('authorization') auth: string | undefined, @Body() body: { memberId?: string; phone?: string }) {
    return this.mobileService.renewMemberToken(auth, body);
  }

  /** Reception: define or reset a visitor's PIN. */
  @Post('admin/members/:id/pin')
  async adminSetPin(@Param('id', ParseUUIDPipe) id: string, @Body() body: { pin: string }) {
    const { member } = await this.mobileService.setPin({ memberId: id, pin: body.pin });
    return { member };
  }

  @Post('auth/magic-consume')
  @Public()
  magicConsume(
    @Body() body: {
      token?: string;
      shortCode?: string;
      phone?: string;
      orgSlug?: string;
    },
  ) {
    return this.mobileService.consumeLoginToken(body);
  }

  @Post('admin/members/:id/login-token')
  createLoginToken(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.createLoginToken(id);
  }

  @Post('auth/quick-register')
  @Public()
  quickRegister(@Body() dto: QuickRegisterDto) {
    return this.mobileService.quickRegister(dto);
  }

  @Get('tarifs')
  @Public()
  async tarifs(@Query('org') org?: string) {
    let organizationId: string | undefined;
    if (org) {
      try {
        const resolved = await this.mobileService.resolveOrganizationBySlug(org);
        organizationId = resolved.id;
      } catch {
        organizationId = undefined;
      }
    }
    return this.priceService.findAll(organizationId, { activeOnly: true });
  }

  @Get('seat-settings')
  @Public()
  seatSettings(@Query('org') org?: string) {
    return this.mobileService.getSeatSettings(org);
  }

  @Get('floor-plan')
  @Public()
  floorPlan(
    @Query('org') org?: string,
    @Query('memberId') memberId?: string,
  ) {
    return this.mobileService.getFloorPlanForVisitor(org, memberId);
  }

  /** The answer depends on the caller's network (onSpaceWifi): never reuse a stored copy unchecked */
  @Get('status/:memberId')
  @Public()
  @Header('Cache-Control', 'private, no-cache')
  async status(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Req() req: { headers: Record<string, string | string[] | undefined>; ip?: string },
  ) {
    const [status, onSpaceWifi] = await Promise.all([
      this.mobileService.getStatus(memberId),
      this.mobileService.onSpaceWifi(memberId, requestIp(req)),
    ]);
    return {
      ...status,
      onSpaceWifi,
      session: await this.mobileService.enrichSessionWithSeat(
        status.session as any,
      ),
    };
  }

  @Get('points/:memberId')
  @Public()
  getPoints(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Query('pwa') pwa?: string,
  ) {
    return this.mobileService.getMemberPoints(
      memberId,
      pwa === '1' || pwa === 'true',
    );
  }

  @Post('points/award')
  @Public()
  awardPoints(@Body() dto: AwardPointsDto) {
    return this.mobileService.awardPoints(dto);
  }

  @Post('points/claim')
  @Public()
  claimPoints(@Body() dto: ClaimPendingPointsDto) {
    return this.mobileService.claimPendingPoints(dto.memberId, dto.isPwa);
  }

  @Post('admin/points/adjust')
  adjustPoints(@Body() dto: AdjustPointsDto) {
    return this.mobileService.adminAdjustPoints(dto);
  }

  @Post('admin/points/redeem-visit')
  redeemVisitPoints(@Body() dto: RedeemVisitPointsDto) {
    return this.mobileService.adminRedeemVisitPoints(dto);
  }

  @Get('history/:memberId')
  @Public()
  history(@Param('memberId', ParseUUIDPipe) memberId: string, @Query('since') since?: string) {
    return this.mobileService.getVisitHistory(memberId, since);
  }

  @Get('subscriptions/:memberId')
  @Public()
  subscriptions(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.listMemberSubscriptions(memberId);
  }

  @Patch('profile')
  @Public()
  updateProfile(@Body() dto: UpdateMobileProfileDto) {
    return this.mobileService.updateProfile(dto);
  }

  @Get('community')
  @Public()
  community(@Query('memberId') memberId?: string) {
    return this.mobileService.listCommunity(memberId);
  }

  @Get('community/feed')
  @Public()
  communityFeed(@Query('memberId') memberId?: string) {
    return this.mobileService.communityFeed(memberId);
  }

  @Get('community/member/:id')
  @Public()
  communityMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('viewerId') viewerId?: string,
  ) {
    return this.mobileService.getCommunityMember(id, viewerId);
  }

  @Get('products')
  @Public()
  products(@Query('org') org?: string) {
    return this.mobileService.listProducts(org);
  }

  @Post('order')
  @Public()
  createOrder(@Body() dto: CreateMobileOrderDto) {
    return this.mobileService.createOrder(dto);
  }

  @Patch('order/:id')
  @Public()
  updateOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMobileOrderDto,
  ) {
    return this.mobileService.updateOrder(id, dto.memberId, dto.quantity ?? 1);
  }

  @Patch('order/:id/cancel')
  @Public()
  cancelOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { memberId: string },
  ) {
    return this.mobileService.cancelOrder(id, body.memberId);
  }

  @Get('orders/:memberId')
  @Public()
  orders(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.listOrders(memberId);
  }

  @Post('admin/orders')
  @UseGuards(JwtAuthGuard)
  createAdminOrder(
    @Body()
    body: {
      memberId?: string | null;
      productId: string;
      quantity?: number;
      isPayed?: boolean;
      journalId?: string | null;
      gift?: boolean;
    },
  ) {
    if (!body?.productId) {
      throw new BadRequestException('productId requis');
    }
    return this.mobileService.createAdminOrder(body);
  }

  @Get('admin/orders')
  adminOrders(@Query('date') date?: string) {
    return this.mobileService.listAdminOrders(date);
  }

  @Get('admin/orders/pending')
  pendingOrders() {
    return this.mobileService.listPendingOrders();
  }

  @Patch('admin/orders/:id/confirm')
  confirmOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.confirmOrder(id);
  }

  @Patch('admin/orders/:id/reject')
  rejectOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.rejectOrderAdmin(id);
  }

  @Patch('admin/orders/:id/quantity')
  @UseGuards(JwtAuthGuard)
  setOrderQuantity(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { quantity: number },
  ) {
    return this.mobileService.setAdminOrderQuantity(id, body?.quantity);
  }

  @Patch('admin/orders/:id/pay')
  payOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { isPayed: boolean },
  ) {
    return this.mobileService.setOrderPaid(id, !!body.isPayed);
  }

  @Patch('admin/orders/pay-member-day')
  payMemberDay(
    @Body()
    body: {
      memberId?: string | null;
      isPayed: boolean;
      date?: string;
      anonymous?: boolean;
      journalId?: string | null;
    },
  ) {
    if (!body.memberId && !body.anonymous) {
      throw new BadRequestException('memberId requis');
    }
    return this.mobileService.payMemberDayOrders(
      body.memberId || null,
      !!body.isPayed,
      body.date,
      body.memberId ? null : body.journalId || null,
    );
  }

  @Get('admin/visitor-day/:memberId')
  visitorDay(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.visitorDay(memberId);
  }

  @Get('messages/:memberId')
  @Public()
  inbox(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.listInbox(memberId);
  }

  @Get('messages/:memberId/thread/:peerId')
  @Public()
  thread(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Param('peerId', ParseUUIDPipe) peerId: string,
  ) {
    return this.mobileService.thread(memberId, peerId);
  }

  @Post('messages')
  @Public()
  sendMessage(@Body() dto: CreateCommunityMessageDto) {
    return this.mobileService.sendMessage(dto);
  }

  @Get('resume')
  @Public()
  resume(@Query('phone') phone: string) {
    return this.mobileService.resumeByPhone(phone);
  }

  @Post('session/start')
  @Public()
  startSession(@Body() dto: StartDaySessionDto) {
    return this.mobileService.startDaySession(dto);
  }

  @Post('session/scan-in')
  @Public()
  scanIn(@Body() dto: ScanInDto) {
    return this.mobileService.scanIn(dto.memberId);
  }

  /** The member app's only pointage: checked against the space Wi-Fi (reception's scan-in is not) */
  @Post('session/start-auto')
  @Public()
  async startAutoSession(
    @Body() dto: StartAutoSessionDto,
    @Req() req: { headers: Record<string, string | string[] | undefined>; ip?: string },
  ) {
    return this.scanCodes.startAuto(dto.memberId, dto.scanCode, requestIp(req));
  }

  @Patch('session/:id/fix-tariff')
  @Public()
  fixSessionTariff(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FixSessionTariffDto,
    @Req() req: { user?: { userId?: string } },
  ) {
    // Member app has no admin login. Admin powers only when reception is signed in:
    // a body flag alone must not skip the member checks.
    return this.mobileService.fixSessionTariff(id, dto.priceId, {
      byAdmin: !!dto.byAdmin && !!req.user?.userId,
      memberId: dto.memberId,
      bundleIds: dto.bundleIds,
    });
  }

  @Get('pricing-context')
  @Public()
  pricingContext(
    @Query('org') org?: string,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.mobileService.getPricingContext(org, organizationId);
  }

  @Post('session/claim-seat')
  @Public()
  claimSeat(@Body() dto: ClaimSeatDto) {
    return this.mobileService.claimSeat(
      dto.memberId,
      dto.seatLabel,
      dto.spaceId,
      dto.orgSlug,
    );
  }

  @Patch('session/:id/checkout')
  @Public()
  checkout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CheckoutSessionDto,
  ) {
    return this.mobileService.checkoutSession(id, dto);
  }

  @Patch('session/:id/payment')
  setPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      isPayed: boolean;
      billing?: string;
      offeredAmount?: number;
      /** Money really collected: the rest of the price is offered. */
      receivedAmount?: number;
    },
  ) {
    const billing =
      body.billing === 'checkout' || body.billing === 'fixed'
        ? body.billing
        : 'now';
    const offered = Number(body.offeredAmount);
    const received = Number(body.receivedAmount);
    return this.mobileService.setPaymentStatus(
      id,
      !!body.isPayed,
      billing,
      Number.isFinite(offered) && offered > 0 ? offered : 0,
      body.receivedAmount != null && Number.isFinite(received) && received >= 0
        ? received
        : undefined,
    );
  }

  @Post('subscription/start')
  @Public()
  startSubscription(@Body() dto: StartSubscriptionDto) {
    return this.mobileService.startSubscription(dto);
  }

  @Post('admin/quick-checkin')
  quickCheckIn(@Body() dto: QuickCheckInDto) {
    return this.mobileService.quickCheckIn(dto);
  }

  @Post('admin/clear-space-to-forfait')
  clearSpaceToForfait(
    @Body()
    body: {
      spaceId: string;
      priceId: string;
      includePermanent?: boolean;
      convert?: boolean;
    },
  ) {
    return this.mobileService.clearSpaceToForfait(body);
  }

  @Post('admin/book-space')
  bookSpace(@Body() dto: BookSpaceDto) {
    if (!dto.spaceId && !dto.kind && !dto.tableId) {
      throw new BadRequestException('spaceId, tableId or kind is required');
    }
    return this.mobileService.bookSeatsForMemberByKind(dto.memberId, {
      spaceId: dto.spaceId,
      kind: dto.kind,
      tableId: dto.tableId,
    });
  }

  @Post('admin/move-seat')
  moveSeat(@Body() dto: MoveSeatDto) {
    return this.mobileService.moveSeat(dto);
  }

  @Post('visit-request')
  @Public()
  createVisitRequest(@Body() dto: CreateVisitRequestDto) {
    return this.mobileService.createVisitRequest(dto);
  }

  @Get('visit-request/:id')
  @Public()
  getVisitRequest(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.getVisitRequest(id);
  }

  @Get('admin/visit-requests')
  listVisitRequests(@Query('status') status?: VisitRequestStatus) {
    return this.mobileService.listVisitRequests(status);
  }

  @Get('admin/visit-arrivals')
  listUnackedArrivals() {
    return this.mobileService.listUnackedArrivals();
  }

  @Patch('admin/visit-arrivals/ack')
  acknowledgeArrivals(@Body() body?: { ids?: string[] }) {
    return this.mobileService.acknowledgeArrivals(body?.ids);
  }

  @Patch('admin/visit-requests/:id/approve')
  approveVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body?: { seatLabel?: string; spaceId?: string; occupyWhole?: boolean },
  ) {
    return this.mobileService.approveVisitRequest(
      id,
      body?.seatLabel,
      body?.spaceId,
      body?.occupyWhole,
    );
  }

  @Patch('admin/visit-requests/:id/reject')
  rejectVisitRequest(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.rejectVisitRequest(id);
  }

  @Patch('visit-request/:id/cancel')
  @Public()
  cancelVisitRequest(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { memberId: string },
  ) {
    return this.mobileService.cancelVisitRequest(id, body.memberId);
  }

  @Post('admin/staff-message')
  sendStaffMessage(@Body() dto: CreateStaffMessageDto) {
    return this.mobileService.sendStaffMessage(dto);
  }

  @Post('staff-message')
  @Public()
  sendVisitorStaffMessage(
    @Body() body: { memberId: string; text: string },
  ) {
    return this.mobileService.sendVisitorToStaff(body);
  }

  @Get('admin/staff-inbox')
  @UseGuards(JwtAuthGuard)
  staffInbox(@Query('q') q?: string, @Query('organizationId') organizationId?: string) {
    return this.mobileService.listStaffInbox(q, organizationId);
  }

  @Patch('staff-thread/:memberId/read')
  @Public()
  markStaffThreadRead(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() body: { as?: 'member' | 'staff' },
  ) {
    return this.mobileService.markStaffThreadRead(
      memberId,
      body.as === 'staff' ? 'staff' : 'member',
    );
  }

  @Get('staff-messages/:memberId')
  @Public()
  listStaffMessages(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Query('unread') unread?: string,
  ) {
    return this.mobileService.listStaffMessages(memberId, unread === '1');
  }

  @Patch('staff-messages/:id/read')
  @Public()
  markStaffMessageRead(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.markStaffMessageRead(id);
  }

  @Get('push/vapid-public-key')
  @Public()
  vapidPublicKey() {
    return this.mobileService.getVapidPublicKey();
  }

  @Post('push/subscribe')
  @Public()
  pushSubscribe(
    @Body()
    body: {
      memberId: string;
      endpoint: string;
      keys: { p256dh: string; auth: string };
      userAgent?: string;
    },
  ) {
    return this.mobileService.savePushSubscription(body);
  }

  @Post('push/unsubscribe')
  @Public()
  pushUnsubscribe(@Body() body: { memberId?: string; endpoint: string }) {
    return this.mobileService.removePushSubscription(body);
  }

  @Post('auth/lookup-phone')
  @Public()
  lookupPhone(@Body() body: { phone: string; orgSlug?: string }) {
    return this.mobileService.lookupPhone(body);
  }

  @Post('booking-request')
  @Public()
  createBooking(
    @Body()
    body: {
      memberId: string;
      kind: 'ROOM' | 'SEAT';
      spaceId?: string;
      seatLabel?: string;
      seatLabels?: string[];
      places?: number;
      seatSpaceId?: string;
      date: string;
      startTime: string;
      endTime: string;
      note?: string;
    },
  ) {
    return this.mobileService.createBookingRequest(body);
  }

  /** Seats / rooms already requested on that date + time (shown as occupied). */
  @Get('booking-availability')
  @Public()
  bookingAvailability(
    @Query('org') org: string,
    @Query('date') date: string,
    @Query('start') start: string,
    @Query('end') end: string,
  ) {
    return this.mobileService.bookingAvailability({
      orgSlug: org,
      date,
      startTime: start,
      endTime: end,
    });
  }

  @Get('review/:memberId')
  @Public()
  reviewPrompt(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.reviewPrompt(memberId);
  }

  @Get('popups/:memberId')
  @Public()
  popupSettings(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.popupSettings(memberId);
  }

  @Get('house-rules/:memberId')
  @Public()
  houseRules(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.houseRules(memberId);
  }

  @Post('house-rules/:memberId/accept')
  @Public()
  acceptHouseRules(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() body: { version: number },
  ) {
    return this.mobileService.acceptHouseRules(memberId, body?.version);
  }

  @Post('review/:memberId/:action')
  @Public()
  markReview(
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Param('action') action: string,
  ) {
    if (action !== 'click' && action !== 'dismiss') {
      throw new BadRequestException('Action invalide');
    }
    return this.mobileService.markReview(memberId, action);
  }

  /** Profile QR ("Mon QR"): reception scans it to give this member a place. */
  @Get('qr/:memberId')
  @Public()
  memberQr(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.memberQr(memberId);
  }

  @Get('referral/:memberId')
  @Public()
  referral(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.referral(memberId);
  }

  @Post('referral/claim')
  @Public()
  claimReferral(@Body() body: { memberId: string; code: string }) {
    return this.mobileService.claimReferral(body.memberId, body.code);
  }

  @Post('public/booking-request')
  @Public()
  publicBooking(
    @Body()
    body: {
      orgSlug?: string;
      firstName?: string;
      lastName?: string;
      phone?: string;
      kind: 'ROOM' | 'SEAT';
      spaceId?: string;
      seatLabel?: string;
      seatSpaceId?: string;
      date: string;
      startTime: string;
      endTime: string;
      note?: string;
    },
  ) {
    return this.mobileService.publicBookingRequest(body);
  }

  @Get('booking-request/:memberId')
  @Public()
  memberBookings(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.listMemberBookingRequests(memberId);
  }

  @Patch('booking-request/:id/cancel')
  @Public()
  cancelBooking(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { memberId: string },
  ) {
    return this.mobileService.cancelBookingRequest(id, body.memberId);
  }

  /** Came early, keeps the slot: nothing billed until they start */
  @Patch('booking-request/:id/wait')
  @Public()
  waitForBooking(@Param('id', ParseUUIDPipe) id: string, @Body() body: { memberId: string }) {
    if (!isUUID(body?.memberId)) throw new BadRequestException('Membre requis');
    return this.mobileService.waitForBooking({ id, memberId: body.memberId });
  }

  /** Journal: the person of a reservation line is here, the line becomes their visit */
  @Post('admin/journal/:id/arrive')
  @UseGuards(JwtAuthGuard)
  arriveReservation(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.arriveReservation(id);
  }

  @Post('admin/journal/:id/wait')
  @UseGuards(JwtAuthGuard)
  waitReservation(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.waitForBooking({ journalId: id });
  }

  @Get('admin/booking-requests')
  adminBookings(
    @Query('status') status?: VisitRequestStatus,
    @Query('date') date?: string,
  ) {
    return this.mobileService.listBookingRequests(status, date);
  }

  @Patch('admin/booking-requests/:id/approve')
  approveBooking(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.approveBookingRequest(id);
  }

  @Patch('admin/booking-requests/:id/hold-seats')
  @UseGuards(JwtAuthGuard)
  holdBookingSeats(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.holdBookingSeats(id);
  }

  /** « Plan du jour »: abonnement fixed seats on that date (and time range). */
  @Get('admin/abonnement-seats')
  @UseGuards(JwtAuthGuard)
  abonnementSeats(
    @Query('date') date: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
  ) {
    return this.mobileService.abonnementSeatsOn(date, start || undefined, end || undefined);
  }

  @Get('admin/booking-requests/:id/taken-seats')
  @UseGuards(JwtAuthGuard)
  bookingTakenSeats(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.bookingTakenSeats(id);
  }

  /** Reception moves a booking to other free seats (also after acceptance). */
  @Patch('admin/booking-requests/:id/seats')
  @UseGuards(JwtAuthGuard)
  changeBookingSeats(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { seatLabels?: string[]; seatSpaceId?: string },
  ) {
    return this.mobileService.changeBookingSeats(id, {
      seatLabels: Array.isArray(body?.seatLabels) ? body.seatLabels.map(String) : [],
      seatSpaceId: typeof body?.seatSpaceId === 'string' ? body.seatSpaceId : undefined,
    });
  }

  @Delete('admin/booking-requests/:id')
  @UseGuards(JwtAuthGuard)
  deleteBooking(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.deleteBookingRequest(id);
  }

  @Patch('admin/booking-requests/:id/cancel')
  @UseGuards(JwtAuthGuard)
  adminCancelBooking(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { keepFee?: boolean },
  ) {
    return this.mobileService.adminCancelBookingRequest(
      id,
      body?.keepFee !== false,
    );
  }

  @Get('member/:memberId/booking-fees')
  @Public()
  memberBookingFees(@Param('memberId', ParseUUIDPipe) memberId: string) {
    return this.mobileService.openBookingFees(memberId);
  }

  @Patch('admin/booking-requests/:id/reject')
  rejectBooking(@Param('id', ParseUUIDPipe) id: string) {
    return this.mobileService.rejectBookingRequest(id);
  }
}
