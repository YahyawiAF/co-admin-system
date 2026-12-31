import { JwtModule } from '@nestjs/jwt';
import { Module } from '@nestjs/common';
import { PrismaService } from 'database/prisma.service';
import { MemberModule } from '../member/member.module';
import { ExpensesModule } from '../expense/expense.module';
import { PushModule } from '../push/push.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { PerformanceService } from './performance.service';
import { OutreachService } from './outreach.service';
import { CampaignService } from './campaign.service';
import { ClientsService } from './clients.service';
import { NewcomersService } from './newcomers.service';
import { ForecastService } from './forecast.service';
import { DayLabelsService } from './day-labels.service';
import { FinanceYearService } from './finance-year.service';

@Module({
  imports: [MemberModule, ExpensesModule, PushModule, JwtModule.register({ secret: process.env.JWT_ACCESS_SECRET })],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, PerformanceService, OutreachService, CampaignService, ClientsService, NewcomersService, ForecastService, FinanceYearService, DayLabelsService, PrismaService],
  exports: [AnalyticsService, PerformanceService, OutreachService, CampaignService, ClientsService, NewcomersService, ForecastService, FinanceYearService, DayLabelsService],
})
export class AnalyticsModule {}
