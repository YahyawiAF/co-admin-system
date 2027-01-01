import { Public } from 'common/decorator/access.decorator';
import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { PromotionService } from './promotion.service';

type Body_ = Parameters<PromotionService['create']>[1];

@Controller()
export class PromotionController {
  constructor(private readonly promotions: PromotionService) {}

  @Get('promotions')
  list(@Query('facilityId') facilityId?: string) {
    return this.promotions.list(facilityId);
  }

  @Post('promotions')
  create(@Query('facilityId') facilityId: string | undefined, @Body() body: Body_) {
    return this.promotions.create(facilityId, body);
  }

  @Patch('promotions/:id')
  update(@Param('id') id: string, @Body() body: Body_) {
    return this.promotions.update(id, body);
  }

  @Delete('promotions/:id')
  remove(@Param('id') id: string) {
    return this.promotions.remove(id);
  }

  /** Member app: live offers for this member (golden card popup). */
  @Get('mobile/promotions')
  @Public()
  forMember(@Query('orgSlug') orgSlug: string, @Query('memberId') memberId?: string) {
    return this.promotions.forMember(orgSlug, memberId || null);
  }

  /** Member app: gift-with-pass vouchers of the open visit. */
  @Get('mobile/promotions/vouchers')
  @Public()
  vouchers(@Query('memberId') memberId?: string) {
    return memberId ? this.promotions.vouchersForMember(memberId) : [];
  }

  /** Reception: café prices with promos / tarif gift for one member or visit (Journal « add a drink »). */
  @Get('promotions/cafe-prices')
  cafePrices(@Query('memberId') memberId?: string, @Query('journalId') journalId?: string) {
    return this.promotions.cafePrices({ memberId: memberId || null, journalId: journalId || null });
  }

  /** Reception: vouchers of one visit. */
  @Get('promotions/vouchers')
  journalVouchers(@Query('journalId') journalId?: string) {
    return journalId ? this.promotions.vouchersForJournal(journalId) : [];
  }

  @Post('mobile/promotions/:id/track')
  @Public()
  track(@Param('id') id: string, @Body() body: { kind?: string }) {
    return this.promotions.track(id, body?.kind === 'click' ? 'click' : 'view');
  }
}
